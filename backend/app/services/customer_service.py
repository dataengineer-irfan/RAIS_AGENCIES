import time
from typing import List, Optional, Tuple, Dict, Any
from decimal import Decimal
from datetime import datetime, date
from sqlalchemy.orm import Session
from sqlalchemy import func, or_
from app.models.customer import Customer
from app.models.invoice import Invoice, InvoiceItem
from app.models.payment import Payment, PaymentAllocation
from app.models.order import Order
from app.models.catalogue import Product
from app.models.inventory import StockMovement
from app.schemas.customer import CustomerCreate, CustomerUpdate, CustomerResponse, CustomerSummary
from app.schemas.reports import CustomerLedgerEntry
from app.core.exceptions import EntityNotFoundException, RaisAppException
from app.services.sequence_service import SequenceService
from app.services.audit_service import AuditService
from app.domain.enums import AuditAction, InvoiceStatus, CustomerStatus
from app.core.datetime_utils import get_ist_today

_CUSTOMERS_LIST_CACHE: Dict[str, Any] = {}
_CUSTOMERS_LIST_CACHE_TTL: float = 120.0  # 2 minutes server-side RAM cache

class CustomerService:
    @staticmethod
    def invalidate_list_cache():
        _CUSTOMERS_LIST_CACHE.clear()

    @staticmethod
    def is_credit_cash_account(customer: Optional[Customer]) -> bool:
        """Identifies shared walk-in credit buckets (e.g. CUST-0051 CASH Account - Credit)."""
        if not customer:
            return False
        code = (getattr(customer, "customer_code", None) or "").upper().strip()
        bname = (getattr(customer, "business_name", None) or "").lower().strip()
        cperson = (getattr(customer, "contact_person", None) or "").lower().strip()
        return code == "CUST-0051" or (
            "cash" in bname and ("credit" in bname or "credit" in cperson)
        )

    @staticmethod
    def normalize_party_note(notes: Optional[str]) -> str:
        """Normalizes walk-in party notes for isolating shared credit account bills."""
        return " ".join((notes or "").strip().lower().split())

    @staticmethod
    def get_party_isolation_key(inv: Optional[Invoice]) -> str:
        """
        Resolves canonical party isolation key for shared walk-in credit accounts (CUST-0051):
        Prefers normalized `walkin_name` or clean `notes` (matching historical note-only bills),
        and falls back to normalized 10-digit `walkin_phone` when name/note is blank.
        """
        if not inv:
            return ""
        wname = CustomerService.normalize_party_note(getattr(inv, "walkin_name", None))
        if wname:
            return wname
        inote = CustomerService.normalize_party_note(getattr(inv, "notes", None))
        if inote and inote not in ("cash account - direct settlement", "auto-settled"):
            return inote
        wphone = (getattr(inv, "walkin_phone", None) or "").strip()
        digits = "".join(ch for ch in wphone if ch.isdigit())
        norm_phone = digits[-10:] if len(digits) >= 10 else digits
        return f"phone:{norm_phone}" if norm_phone else ""

    @staticmethod
    def get_shared_credit_party_balances_map(
        db: Session,
        customer_ids: List[str]
    ) -> Dict[Tuple[str, str], Decimal]:
        """Returns {(customer_id, party_isolation_key): open_outstanding_sum} for shared credit buckets."""
        if not customer_ids:
            return {}
        open_statuses = [
            InvoiceStatus.ISSUED.value,
            InvoiceStatus.PARTIALLY_PAID.value,
            InvoiceStatus.OVERDUE.value,
        ]
        rows = db.query(
            Invoice.customer_id,
            Invoice.walkin_name,
            Invoice.walkin_phone,
            Invoice.notes,
            Invoice.outstanding_amount
        ).filter(
            Invoice.customer_id.in_(customer_ids),
            Invoice.status.in_(open_statuses),
            Invoice.outstanding_amount > Decimal("0.00")
        ).all()
        party_map: Dict[Tuple[str, str], Decimal] = {}
        for cid, wname, wphone, inv_notes, out_amt in rows:
            pkey = CustomerService.normalize_party_note(wname)
            if not pkey:
                n = CustomerService.normalize_party_note(inv_notes)
                if n and n not in ("cash account - direct settlement", "auto-settled"):
                    pkey = n
            if not pkey and wphone:
                digits = "".join(ch for ch in str(wphone) if ch.isdigit())
                np = digits[-10:] if len(digits) >= 10 else digits
                if np:
                    pkey = f"phone:{np}"
            if not pkey:
                continue
            key = (str(cid), pkey)
            party_map[key] = party_map.get(key, Decimal("0.00")) + Decimal(str(out_amt or "0.00"))
        return party_map

    @staticmethod
    def get_isolated_credit_invoice_balance(db: Session, inv: Invoice) -> Decimal:
        """
        Computes party-isolated outstanding balance for an invoice on a shared credit bucket
        (e.g. CUST-0051), preventing different walk-in parties (e.g. Moti Studio vs Royal Bakery)
        from mixing in bill balances, WhatsApp texts, or prints.
        """
        inv_out = Decimal(str(inv.outstanding_amount or "0.00")) if inv.status != InvoiceStatus.DRAFT.value else Decimal("0.00")
        pkey = CustomerService.get_party_isolation_key(inv)
        if not pkey:
            return inv_out
        party_map = CustomerService.get_shared_credit_party_balances_map(db, [str(inv.customer_id)])
        return party_map.get((str(inv.customer_id), pkey), inv_out)

    @staticmethod
    def get_isolated_credit_payment_balance(db: Session, payment: Payment) -> Decimal:
        """
        Computes party-isolated remaining outstanding balance for a payment on a shared
        credit bucket (CUST-0051), scoped strictly to the party/bills settled by this payment.
        """
        if not payment or not getattr(payment, "allocations", None):
            return Decimal("0.00")
        cust_id = str(payment.customer_id)
        party_map = CustomerService.get_shared_credit_party_balances_map(db, [cust_id])
        seen_parties = set()
        total_due = Decimal("0.00")
        for alloc in payment.allocations:
            inv = getattr(alloc, "invoice", None)
            if not inv:
                continue
            pkey = CustomerService.get_party_isolation_key(inv)
            if pkey:
                if pkey not in seen_parties:
                    seen_parties.add(pkey)
                    total_due += party_map.get((cust_id, pkey), Decimal("0.00"))
            else:
                total_due += Decimal(str(inv.outstanding_amount or "0.00"))
        return total_due

    @staticmethod
    def get_customer_balances(db: Session, customer_id: str) -> Tuple[Decimal, Decimal, Decimal]:
        """
        Calculates live total invoiced, total paid, and outstanding balance for a customer.
        outstanding = opening_balance + total_invoiced - total_paid
        """
        customer = db.query(Customer).filter(Customer.id == customer_id).first()
        opening_balance = Decimal(str(customer.opening_balance or "0.00")) if customer else Decimal("0.00")

        valid_statuses = [
            InvoiceStatus.ISSUED.value,
            InvoiceStatus.PARTIALLY_PAID.value,
            InvoiceStatus.PAID.value,
            InvoiceStatus.OVERDUE.value
        ]
        
        # Invoiced total
        invoiced_query = db.query(func.sum(Invoice.total_amount)).filter(
            Invoice.customer_id == customer_id,
            Invoice.status.in_(valid_statuses)
        ).scalar()
        total_invoiced = Decimal(str(invoiced_query or "0.00"))

        # Paid total across active payments
        paid_query = db.query(func.sum(Payment.amount)).filter(
            Payment.customer_id == customer_id,
            Payment.status != "CANCELLED"
        ).scalar()
        total_paid = Decimal(str(paid_query or "0.00"))

        # Outstanding = opening_balance + invoiced - paid
        outstanding_balance = opening_balance + total_invoiced - total_paid

        return total_invoiced, total_paid, outstanding_balance

    @staticmethod
    def get_customer_balances_map(db: Session, customer_ids: List[str]) -> Dict[str, Decimal]:
        """
        High-performance batched balance computation:
        Eliminates N+1 query bottlenecks by batching opening balances, invoices, and payments in 3 grouped queries.
        """
        if not customer_ids:
            return {}

        valid_statuses = [
            InvoiceStatus.ISSUED.value,
            InvoiceStatus.PARTIALLY_PAID.value,
            InvoiceStatus.PAID.value,
            InvoiceStatus.OVERDUE.value
        ]

        cust_rows = db.query(Customer.id, Customer.opening_balance).filter(Customer.id.in_(customer_ids)).all()
        ob_map = {cid: Decimal(str(ob or "0.00")) for cid, ob in cust_rows}

        inv_rows = db.query(
            Invoice.customer_id,
            func.coalesce(func.sum(Invoice.total_amount), 0)
        ).filter(
            Invoice.customer_id.in_(customer_ids),
            Invoice.status.in_(valid_statuses)
        ).group_by(Invoice.customer_id).all()
        inv_map = {cid: Decimal(str(tot)) for cid, tot in inv_rows}

        pay_rows = db.query(
            Payment.customer_id,
            func.coalesce(func.sum(Payment.amount), 0)
        ).filter(
            Payment.customer_id.in_(customer_ids),
            Payment.status != "CANCELLED"
        ).group_by(Payment.customer_id).all()
        pay_map = {cid: Decimal(str(tot)) for cid, tot in pay_rows}

        balance_map = {}
        for cid in customer_ids:
            ob = ob_map.get(cid, Decimal("0.00"))
            inv_tot = inv_map.get(cid, Decimal("0.00"))
            pay_tot = pay_map.get(cid, Decimal("0.00"))
            balance_map[cid] = ob + inv_tot - pay_tot

        return balance_map

    @staticmethod
    def get_customer_profit(db: Session, customer_id: str) -> Decimal:
        """
        Calculates live cumulative gross profit for a single customer:
        gross_profit = sum(line_total - (quantity * purchase_cost))
        Fallback cost is 80% of wholesale base_price (or line_total) if purchase cost is unrecorded.
        """
        valid_statuses = [
            InvoiceStatus.ISSUED.value,
            InvoiceStatus.PARTIALLY_PAID.value,
            InvoiceStatus.PAID.value,
            InvoiceStatus.OVERDUE.value
        ]

        cost_rows = db.query(
            StockMovement.product_id,
            StockMovement.purchase_cost
        ).filter(StockMovement.purchase_cost.isnot(None))\
         .order_by(StockMovement.created_at.desc()).all()
        cost_map = {}
        for row in cost_rows:
            if row.product_id not in cost_map and row.purchase_cost is not None:
                cost_map[row.product_id] = Decimal(str(row.purchase_cost))

        inv_items = db.query(
            InvoiceItem.product_id,
            InvoiceItem.quantity,
            InvoiceItem.line_total,
            Product.base_price,
            Product.purchase_cost,
            InvoiceItem.landed_cost
        ).join(Invoice, Invoice.id == InvoiceItem.invoice_id)\
         .outerjoin(Product, Product.id == InvoiceItem.product_id)\
         .filter(
            Invoice.customer_id == customer_id,
            Invoice.status.in_(valid_statuses)
        ).all()

        total_profit = Decimal("0.00")
        for row in inv_items:
            pid = row[0]
            qty = Decimal(str(row[1] or "0"))
            ltotal = Decimal(str(row[2] or "0"))
            base_p = Decimal(str(row[3] or "0")) if row[3] is not None else Decimal("0")
            prod_cost = Decimal(str(row[4] or "0")) if row[4] is not None else Decimal("0")
            frozen_cost = Decimal(str(row[5])) if len(row) > 5 and row[5] is not None else None

            pcost = frozen_cost or (prod_cost if prod_cost > Decimal("0") else None) or cost_map.get(pid)
            if pcost and pcost > Decimal("0"):
                cogs = pcost * qty
            elif base_p > Decimal("0"):
                cogs = base_p * Decimal("0.80") * qty
            else:
                cogs = ltotal * Decimal("0.80")

            total_profit += (ltotal - cogs)

        return total_profit.quantize(Decimal("0.01"))

    @staticmethod
    def normalize_party_name(name: Optional[str]) -> str:
        """Normalizes a business/party name for safe duplicate detection."""
        return " ".join((name or "").strip().lower().split())

    @staticmethod
    def is_generic_cash_party(customer: Optional[Customer]) -> bool:
        """Identifies shared walk-in/cash accounts that must never be auto-merged."""
        if not customer:
            return False
        code = (getattr(customer, "customer_code", None) or "").upper().strip()
        bname = (getattr(customer, "business_name", None) or "").lower().strip()
        return (
            code == "CUST-0051"
            or "walk-in" in bname
            or "walkin" in bname
            or "cash" in bname
        )

    @staticmethod
    def find_party_by_normalized_name(db: Session, business_name: Optional[str]) -> Optional[Customer]:
        """Finds an existing non-generic party matching the normalized business name, preferring CUST- records."""
        norm = CustomerService.normalize_party_name(business_name)
        if not norm:
            return None
        candidates = db.query(Customer).order_by(Customer.created_at.asc()).all()
        matches = [
            c for c in candidates
            if not CustomerService.is_generic_cash_party(c)
            and CustomerService.normalize_party_name(c.business_name) == norm
        ]
        if not matches:
            return None
        matches.sort(key=lambda c: (0 if (c.customer_code or "").upper().startswith("CUST-") else 1, c.created_at))
        return matches[0]

    @staticmethod
    def merge_parties(db: Session, master_id: str, duplicate_id: str) -> Customer:
        """
        Merges a duplicate Customer/Vendor row into the canonical master row.
        Reassigns all sales, ledger, purchase, vendor-accounting, and alias records
        without losing any invoices, pricing history, or supplier payables.
        """
        from app.models.quotation import Quotation
        from app.models.customer_ledger import CustomerLedgerEntry
        from app.models.analytics import CustomerHealthSnapshot
        from app.models.purchase import Purchase
        from app.models.purchase_price_history import PurchasePriceHistory
        from app.models.product_alias import ProductAlias
        from app.models.vendor_accounting import VendorPayment, ContraSettlement, PurchaseReturn

        if master_id == duplicate_id:
            master = db.query(Customer).filter(Customer.id == master_id).first()
            if not master:
                raise EntityNotFoundException("Customer", master_id)
            return master

        master = db.query(Customer).filter(Customer.id == master_id).first()
        dup = db.query(Customer).filter(Customer.id == duplicate_id).first()
        if not master:
            raise EntityNotFoundException("Customer", master_id)
        if not dup:
            raise EntityNotFoundException("Customer", duplicate_id)

        # Re-point sales & customer ledger foreign keys
        db.query(Invoice).filter(Invoice.customer_id == dup.id).update({"customer_id": master.id}, synchronize_session=False)
        db.query(Payment).filter(Payment.customer_id == dup.id).update({"customer_id": master.id}, synchronize_session=False)
        db.query(Order).filter(Order.customer_id == dup.id).update({"customer_id": master.id}, synchronize_session=False)
        db.query(Quotation).filter(Quotation.customer_id == dup.id).update({"customer_id": master.id}, synchronize_session=False)
        db.query(CustomerLedgerEntry).filter(CustomerLedgerEntry.customer_id == dup.id).update({"customer_id": master.id}, synchronize_session=False)
        db.query(CustomerHealthSnapshot).filter(CustomerHealthSnapshot.customer_id == dup.id).update({"customer_id": master.id}, synchronize_session=False)

        # Re-point supplier & vendor-accounting foreign keys
        db.query(Purchase).filter(Purchase.vendor_id == dup.id).update({"vendor_id": master.id}, synchronize_session=False)
        db.query(VendorPayment).filter(VendorPayment.vendor_id == dup.id).update({"vendor_id": master.id}, synchronize_session=False)
        db.query(PurchaseReturn).filter(PurchaseReturn.vendor_id == dup.id).update({"vendor_id": master.id}, synchronize_session=False)
        db.query(ContraSettlement).filter(ContraSettlement.party_id == dup.id).update({"party_id": master.id}, synchronize_session=False)
        db.query(PurchasePriceHistory).filter(PurchasePriceHistory.vendor_id == dup.id).update({"vendor_id": master.id}, synchronize_session=False)
        db.query(ProductAlias).filter(ProductAlias.vendor_id == dup.id).update({"vendor_id": master.id}, synchronize_session=False)

        # Determine unified party_type
        roles = {master.party_type or "CUSTOMER", dup.party_type or "CUSTOMER"}
        if (master.customer_code or "").upper().startswith("VEND-"):
            roles.add("SUPPLIER")
        if (dup.customer_code or "").upper().startswith("VEND-"):
            roles.add("SUPPLIER")
        if (master.customer_code or "").upper().startswith("CUST-"):
            roles.add("CUSTOMER")
        if (dup.customer_code or "").upper().startswith("CUST-"):
            roles.add("CUSTOMER")
        if "BOTH" in roles or ("CUSTOMER" in roles and "SUPPLIER" in roles):
            master.party_type = "BOTH"

        # Merge additive opening balances and missing profile fields
        master.opening_balance = Decimal(str(master.opening_balance or "0.00")) + Decimal(str(dup.opening_balance or "0.00"))
        master.opening_payable_balance = Decimal(str(master.opening_payable_balance or "0.00")) + Decimal(str(dup.opening_payable_balance or "0.00"))

        for field in ("gstin", "payment_terms", "preferred_payment_method", "email", "secondary_phone"):
            if not getattr(master, field, None) and getattr(dup, field, None):
                setattr(master, field, getattr(dup, field))

        if dup.notes and dup.notes.strip():
            existing_notes = (master.notes or "").strip()
            if dup.notes.strip() not in existing_notes:
                master.notes = f"{existing_notes}\n{dup.notes.strip()}".strip() if existing_notes else dup.notes.strip()

        db.delete(dup)
        db.commit()
        db.refresh(master)
        CustomerService.invalidate_alerts_cache()
        return master

    @staticmethod
    def consolidate_duplicate_parties(db: Session) -> int:
        """
        Safely merges exact-name duplicate CUST- + VEND- rows (e.g. 'Citi Agencies'
        created separately under Customers and Vendors) onto the canonical CUST- record
        with party_type='BOTH'. Returns the number of duplicate rows merged.
        """
        all_parties = db.query(Customer).order_by(Customer.created_at.asc()).all()
        groups: Dict[str, List[Customer]] = {}
        for p in all_parties:
            if CustomerService.is_generic_cash_party(p):
                continue
            norm = CustomerService.normalize_party_name(p.business_name)
            if not norm:
                continue
            groups.setdefault(norm, []).append(p)

        merged_count = 0
        for _, members in groups.items():
            if len(members) < 2:
                continue
            has_cust = any((m.customer_code or "").upper().startswith("CUST-") for m in members)
            has_vend = any((m.customer_code or "").upper().startswith("VEND-") for m in members)
            if not (has_cust and has_vend):
                continue

            # Prefer CUST- record with existing sales invoices, then earliest CUST-
            inv_counts = dict(
                db.query(Invoice.customer_id, func.count(Invoice.id))
                .filter(Invoice.customer_id.in_([m.id for m in members]))
                .group_by(Invoice.customer_id)
                .all()
            )
            members.sort(
                key=lambda m: (
                    0 if (m.customer_code or "").upper().startswith("CUST-") else 1,
                    -(inv_counts.get(m.id, 0)),
                    m.created_at,
                )
            )
            master = members[0]
            for dup in members[1:]:
                if (dup.customer_code or "").upper().startswith("VEND-"):
                    CustomerService.merge_parties(db, master.id, dup.id)
                    merged_count += 1
        return merged_count

    @staticmethod
    def list_customers(
        db: Session,
        search: Optional[str] = None,
        status: Optional[str] = None,
        party_type: Optional[str] = None,
        skip: int = 0,
        limit: int = 100
    ) -> List[CustomerResponse]:
        db_bind_id = id(db.get_bind()) if db.get_bind() is not None else "no_bind"
        cache_key = f"{db_bind_id}_{search}_{status}_{party_type}_{skip}_{limit}"
        now_ts = time.time()
        if cache_key in _CUSTOMERS_LIST_CACHE:
            ts, cached_data = _CUSTOMERS_LIST_CACHE[cache_key]
            if now_ts - ts < _CUSTOMERS_LIST_CACHE_TTL:
                return cached_data

        query = db.query(Customer)
        if party_type and party_type.upper() != "ALL":
            pt = party_type.upper()
            if pt == "CUSTOMER":
                query = query.filter(Customer.party_type.in_(["CUSTOMER", "BOTH"]))
            elif pt == "SUPPLIER":
                query = query.filter(Customer.party_type.in_(["SUPPLIER", "BOTH"]))
            else:
                query = query.filter(Customer.party_type == pt)
        elif not party_type:
            # Default sales/billing view excludes pure SUPPLIER-only vendors
            query = query.filter(Customer.party_type.in_(["CUSTOMER", "BOTH"]))
        if status:
            query = query.filter(Customer.status == status)
        if search:
            pattern = f"%{search}%"
            query = query.filter(
                or_(
                    Customer.business_name.ilike(pattern),
                    Customer.contact_person.ilike(pattern),
                    Customer.customer_code.ilike(pattern),
                    Customer.phone.ilike(pattern),
                    Customer.city.ilike(pattern)
                )
            )
        customers = query.order_by(Customer.business_name.asc()).offset(skip).limit(limit).all()
        if not customers:
            return []
        
        cust_ids = [c.id for c in customers]
        valid_statuses = [
            InvoiceStatus.ISSUED.value,
            InvoiceStatus.PARTIALLY_PAID.value,
            InvoiceStatus.PAID.value,
            InvoiceStatus.OVERDUE.value
        ]

        # Single batch query for invoice totals
        inv_stats = db.query(
            Invoice.customer_id,
            func.sum(Invoice.total_amount).label("total_invoiced"),
            func.sum(Invoice.outstanding_amount).label("total_outstanding")
        ).filter(
            Invoice.customer_id.in_(cust_ids),
            Invoice.status.in_(valid_statuses)
        ).group_by(Invoice.customer_id).all()

        invoiced_map = {row[0]: Decimal(str(row[1] or "0.00")) for row in inv_stats}
        outstanding_map = {row[0]: Decimal(str(row[2] or "0.00")) for row in inv_stats}

        # Single batch query for payment totals
        pay_stats = db.query(
            Payment.customer_id,
            func.sum(Payment.amount).label("total_paid")
        ).filter(
            Payment.customer_id.in_(cust_ids),
            Payment.status != "CANCELLED"
        ).group_by(Payment.customer_id).all()

        paid_map = {row[0]: Decimal(str(row[1] or "0.00")) for row in pay_stats}

        # Single batch query for earliest invoice date per customer
        first_inv_rows = db.query(
            Invoice.customer_id,
            func.min(Invoice.invoice_date).label("first_inv")
        ).filter(
            Invoice.customer_id.in_(cust_ids),
            Invoice.status.in_(valid_statuses)
        ).group_by(Invoice.customer_id).all()
        first_inv_map = {row[0]: row[1] for row in first_inv_rows}

        # Single batch query for product purchase costs (latest cost per SKU)
        cost_rows = db.query(
            StockMovement.product_id,
            StockMovement.purchase_cost
        ).filter(StockMovement.purchase_cost.isnot(None))\
         .order_by(StockMovement.created_at.desc()).all()
        cost_map = {}
        for row in cost_rows:
            if row.product_id not in cost_map and row.purchase_cost is not None:
                cost_map[row.product_id] = Decimal(str(row.purchase_cost))

        # Single batch query for invoice items aggregated per customer/SKU/description
        from app.services.cost_resolver import (
            compute_cogs_with_snapshot,
            historical_cogs_columns,
        )
        rec_cost_col, uncov_qty_col, uncov_rev_col = historical_cogs_columns()
        inv_item_rows = db.query(
            Invoice.customer_id,
            InvoiceItem.product_id,
            func.coalesce(func.sum(InvoiceItem.quantity), 0),
            func.coalesce(func.sum(InvoiceItem.line_total), 0),
            Product.base_price,
            InvoiceItem.item_description,
            Product.purchase_cost,
            rec_cost_col,
            uncov_qty_col,
            uncov_rev_col,
        ).join(InvoiceItem, Invoice.id == InvoiceItem.invoice_id)\
         .outerjoin(Product, Product.id == InvoiceItem.product_id)\
         .filter(
            Invoice.customer_id.in_(cust_ids),
            Invoice.status.in_(valid_statuses)
        ).group_by(
            Invoice.customer_id,
            InvoiceItem.product_id,
            Product.base_price,
            InvoiceItem.item_description,
            Product.purchase_cost
        ).all()

        profit_map = {cid: Decimal("0.00") for cid in cust_ids}
        items_map = {cid: [] for cid in cust_ids}
        for row in inv_item_rows:
            cid = row[0]
            pid = row[1]
            qty = Decimal(str(row[2] or "0"))
            ltotal = Decimal(str(row[3] or "0"))
            base_p = Decimal(str(row[4] or "0")) if row[4] is not None else Decimal("0")
            desc = (row[5] or "").strip()
            prod_cost = Decimal(str(row[6] or "0")) if len(row) > 6 and row[6] is not None else Decimal("0")
            rec_cost = row[7]
            uncov_qty = row[8]
            uncov_rev = row[9]

            if desc and desc not in items_map[cid] and len(items_map[cid]) < 8:
                items_map[cid].append(desc)

            pcost = (prod_cost if prod_cost > Decimal("0") else None) or cost_map.get(pid)
            if not pcost and base_p > Decimal("0"):
                pcost = base_p * Decimal("0.80")
            cogs = compute_cogs_with_snapshot(rec_cost, uncov_qty, uncov_rev, pcost)

            profit = ltotal - cogs
            profit_map[cid] = profit_map.get(cid, Decimal("0.00")) + profit

        result = []
        for c in customers:
            opening_balance = Decimal(str(c.opening_balance or "0.00"))
            total_invoiced = invoiced_map.get(c.id, Decimal("0.00"))
            total_paid = paid_map.get(c.id, Decimal("0.00"))
            outstanding = opening_balance + total_invoiced - total_paid
            first_inv = first_inv_map.get(c.id)
            cust_since = datetime.combine(first_inv, datetime.min.time()) if first_inv else c.created_at

            c_resp = CustomerResponse(
                id=c.id,
                customer_code=c.customer_code,
                party_type=c.party_type or "CUSTOMER",
                business_name=c.business_name,
                contact_person=c.contact_person,
                phone=c.phone,
                secondary_phone=c.secondary_phone,
                email=c.email,
                address_line1=c.address_line1,
                address_line2=c.address_line2,
                city=c.city,
                state=c.state,
                pincode=c.pincode,
                gstin=c.gstin,
                credit_limit=c.credit_limit,
                opening_balance=opening_balance,
                status=c.status,
                notes=c.notes,
                total_invoiced=total_invoiced,
                total_paid=total_paid,
                outstanding_balance=outstanding,
                gross_profit=profit_map.get(c.id, Decimal("0.00")).quantize(Decimal("0.01")),
                top_items=items_map.get(c.id, []),
                first_invoice_date=first_inv,
                customer_since=cust_since,
                created_at=c.created_at,
                updated_at=c.updated_at
            )
            result.append(c_resp)
        _CUSTOMERS_LIST_CACHE[cache_key] = (now_ts, result)
        return result

    @staticmethod
    def get_customer_by_id(db: Session, customer_id: str) -> CustomerResponse:
        c = db.query(Customer).filter(Customer.id == customer_id).first()
        if not c:
            raise EntityNotFoundException("Customer", customer_id)
        
        total_invoiced, total_paid, outstanding = CustomerService.get_customer_balances(db, c.id)
        gross_profit = CustomerService.get_customer_profit(db, c.id)

        valid_statuses = [
            InvoiceStatus.ISSUED.value,
            InvoiceStatus.PARTIALLY_PAID.value,
            InvoiceStatus.PAID.value,
            InvoiceStatus.OVERDUE.value
        ]

        top_items_rows = db.query(InvoiceItem.item_description).join(
            Invoice, Invoice.id == InvoiceItem.invoice_id
        ).filter(
            Invoice.customer_id == c.id,
            Invoice.status.in_(valid_statuses)
        ).distinct().limit(8).all()
        top_items = [r[0] for r in top_items_rows if r[0]]

        first_inv = db.query(func.min(Invoice.invoice_date)).filter(
            Invoice.customer_id == c.id,
            Invoice.status.in_(valid_statuses)
        ).scalar()
        cust_since = datetime.combine(first_inv, datetime.min.time()) if first_inv else c.created_at

        return CustomerResponse(
            id=c.id,
            customer_code=c.customer_code,
            party_type=c.party_type or "CUSTOMER",
            business_name=c.business_name,
            contact_person=c.contact_person,
            phone=c.phone,
            secondary_phone=c.secondary_phone,
            email=c.email,
            address_line1=c.address_line1,
            address_line2=c.address_line2,
            city=c.city,
            state=c.state,
            pincode=c.pincode,
            gstin=c.gstin,
            credit_limit=c.credit_limit,
            opening_balance=Decimal(str(c.opening_balance or "0.00")),
            status=c.status,
            notes=c.notes,
            total_invoiced=total_invoiced,
            total_paid=total_paid,
            outstanding_balance=outstanding,
            gross_profit=gross_profit,
            top_items=top_items,
            first_invoice_date=first_inv,
            customer_since=cust_since,
            created_at=c.created_at,
            updated_at=c.updated_at
        )

    _ALERTS_CACHE = None
    _ALERTS_CACHE_TIME = 0.0
    _ALERTS_CACHE_TTL = 120.0  # 2 minutes TTL

    @classmethod
    def invalidate_alerts_cache(cls):
        cls._ALERTS_CACHE = None
        cls._ALERTS_CACHE_TIME = 0.0
        cls.invalidate_list_cache()

    @classmethod
    def get_inactive_reorder_alerts(cls, db: Session, days_threshold: int = 5) -> List[Dict[str, Any]]:
        """
        Returns active customer accounts that have not placed an order or had an invoice issued
        within the specified threshold of days (e.g. >= 5, 7, 14 days).
        Includes 1-click WhatsApp restock ping and call links.
        High-performance in-memory caching ensures sub-millisecond tab switching.
        """
        now_ts = time.time()
        today = get_ist_today()

        if cls._ALERTS_CACHE is not None and (now_ts - cls._ALERTS_CACHE_TIME) < cls._ALERTS_CACHE_TTL:
            all_alerts = cls._ALERTS_CACHE
        else:
            customers = (
                db.query(Customer)
                .filter(
                    Customer.status == CustomerStatus.ACTIVE.value,
                    Customer.party_type.in_(["CUSTOMER", "BOTH"]),
                )
                .all()
            )
            if not customers:
                return []

            cust_ids = [c.id for c in customers]

            valid_statuses = [
                InvoiceStatus.ISSUED.value,
                InvoiceStatus.PARTIALLY_PAID.value,
                InvoiceStatus.PAID.value,
                InvoiceStatus.OVERDUE.value
            ]

            # Consolidated query: Latest invoice date AND total invoiced sum in a single SQL roundtrip
            inv_data = db.query(
                Invoice.customer_id,
                func.max(Invoice.invoice_date).label("last_inv"),
                func.sum(Invoice.total_amount).label("tot_inv")
            ).filter(
                Invoice.customer_id.in_(cust_ids),
                Invoice.status.in_(valid_statuses)
            ).group_by(Invoice.customer_id).all()
            last_inv_map = {row[0]: row[1] for row in inv_data}
            inv_tot_map = {row[0]: Decimal(str(row[2] or "0.00")) for row in inv_data}

            # Latest order date per customer
            ord_dates = db.query(
                Order.customer_id,
                func.max(Order.order_date).label("last_ord")
            ).filter(
                Order.customer_id.in_(cust_ids),
                Order.status != "CANCELLED"
            ).group_by(Order.customer_id).all()
            last_ord_map = {row[0]: row[1] for row in ord_dates}

            # Payment totals
            pay_totals = db.query(
                Payment.customer_id,
                func.sum(Payment.amount).label("tot_pay")
            ).filter(
                Payment.customer_id.in_(cust_ids)
            ).group_by(Payment.customer_id).all()
            pay_tot_map = {row[0]: Decimal(str(row[1] or "0.00")) for row in pay_totals}

            # Query recent invoices to map the most recent invoice total per customer
            recent_invoices_query = db.query(
                Invoice.customer_id,
                Invoice.total_amount,
                Invoice.invoice_date
            ).filter(
                Invoice.customer_id.in_(cust_ids),
                Invoice.status.in_(valid_statuses)
            ).order_by(Invoice.invoice_date.desc(), Invoice.created_at.desc()).all()
            
            last_inv_amount_map = {}
            for r_cust_id, r_amount, _ in recent_invoices_query:
                if r_cust_id not in last_inv_amount_map:
                    last_inv_amount_map[r_cust_id] = float(r_amount or 0.0)

            all_alerts = []
            for c in customers:
                candidates = [d for d in [last_ord_map.get(c.id), last_inv_map.get(c.id)] if d is not None]
                last_activity = max(candidates) if candidates else (c.created_at.date() if c.created_at else today)
                days_inactive = (today - last_activity).days

                ob = Decimal(str(c.opening_balance or "0.00"))
                tot_inv = inv_tot_map.get(c.id, Decimal("0.00"))
                tot_pay = pay_tot_map.get(c.id, Decimal("0.00"))
                outstanding = ob + tot_inv - tot_pay

                last_order_amount = last_inv_amount_map.get(c.id, 0.0)
                tot_invoiced_val = float(tot_inv)

                # Prioritize:
                # Priority 1: High lifetime value (>= ₹20,000) OR high last invoice (>= ₹5,000) and inactive >= 5 days
                # Priority 2: Critical dormant (days_inactive >= 7)
                # Priority 3: Standard dormant
                if tot_invoiced_val >= 20000 or last_order_amount >= 5000:
                    priority_tier = 1
                    priority_label = "Priority 1 (High Value)"
                elif days_inactive >= 7:
                    priority_tier = 2
                    priority_label = "Priority 2 (Critical)"
                else:
                    priority_tier = 3
                    priority_label = "Priority 3 (Standard)"

                all_alerts.append({
                    "customer_id": c.id,
                    "customer_code": c.customer_code,
                    "business_name": c.business_name,
                    "contact_person": c.contact_person,
                    "phone": c.phone,
                    "city": c.city or "Rayachoty",
                    "days_inactive": days_inactive,
                    "last_activity_date": str(last_activity),
                    "last_activity_str": f"{days_inactive} days ago ({last_activity.strftime('%d-%b-%Y')})",
                    "outstanding_balance": float(outstanding),
                    "last_order_amount": last_order_amount,
                    "lifetime_spend": tot_invoiced_val,
                    "priority_tier": priority_tier,
                    "priority_label": priority_label
                })

            all_alerts.sort(key=lambda x: (x["priority_tier"], -x["days_inactive"]))
            cls._ALERTS_CACHE = all_alerts
            cls._ALERTS_CACHE_TIME = now_ts

        return [item for item in all_alerts if item["days_inactive"] >= days_threshold]

    @staticmethod
    def create_customer(db: Session, data: CustomerCreate, user_id: Optional[str] = None) -> Customer:
        existing_party = CustomerService.find_party_by_normalized_name(db, data.business_name)
        if existing_party and (existing_party.party_type or "").upper() == "SUPPLIER":
            existing_party.party_type = "BOTH"
            if data.contact_person:
                existing_party.contact_person = data.contact_person
            if data.phone:
                existing_party.phone = data.phone
            if data.address_line1 and (not existing_party.address_line1 or existing_party.address_line1 == "Rayachoty"):
                existing_party.address_line1 = data.address_line1
            if data.credit_limit and Decimal(str(existing_party.credit_limit or "0.00")) == Decimal("0.00"):
                existing_party.credit_limit = data.credit_limit
            if data.opening_balance and Decimal(str(existing_party.opening_balance or "0.00")) == Decimal("0.00"):
                existing_party.opening_balance = data.opening_balance
            for field in ("secondary_phone", "email", "address_line2", "gstin", "notes"):
                val = getattr(data, field, None)
                if val and not getattr(existing_party, field, None):
                    setattr(existing_party, field, val)
            db.flush()
            AuditService.log(db, AuditAction.UPDATE, "Customer", existing_party.id, user_id=user_id, after_state={"party_type": "BOTH"})
            db.commit()
            db.refresh(existing_party)
            CustomerService.invalidate_alerts_cache()
            return existing_party

        code = SequenceService.get_next_sequence(db, "CUST")
        customer = Customer(
            customer_code=code,
            business_name=data.business_name,
            contact_person=data.contact_person,
            phone=data.phone,
            secondary_phone=data.secondary_phone,
            email=data.email,
            address_line1=data.address_line1,
            address_line2=data.address_line2,
            city=data.city,
            state=data.state,
            pincode=data.pincode,
            gstin=data.gstin,
            credit_limit=data.credit_limit,
            opening_balance=data.opening_balance,
            status=CustomerStatus.ACTIVE.value,
            notes=data.notes
        )
        db.add(customer)
        db.flush()
        AuditService.log(db, AuditAction.CREATE, "Customer", customer.id, user_id=user_id, after_state=data.dict())
        db.commit()
        db.refresh(customer)
        CustomerService.invalidate_alerts_cache()
        return customer

    @staticmethod
    def update_customer(db: Session, customer_id: str, data: CustomerUpdate, user_id: Optional[str] = None) -> Customer:
        customer = db.query(Customer).filter(Customer.id == customer_id).first()
        if not customer:
            raise EntityNotFoundException("Customer", customer_id)
        
        before_state = {
            "business_name": customer.business_name,
            "phone": customer.phone,
            "credit_limit": str(customer.credit_limit),
            "status": customer.status
        }
        
        update_dict = data.dict(exclude_unset=True)
        for k, v in update_dict.items():
            setattr(customer, k, v)
            
        db.flush()
        AuditService.log(db, AuditAction.UPDATE, "Customer", customer.id, user_id=user_id, before_state=before_state, after_state=update_dict)
        db.commit()
        db.refresh(customer)
        CustomerService.invalidate_alerts_cache()
        return customer

    @staticmethod
    def record_ledger_entry(
        db: Session,
        customer_id: str,
        entry_date: date,
        entry_type: str,
        reference_id: Optional[str],
        reference_number: Optional[str],
        description: str,
        debit: Decimal,
        credit: Decimal,
        created_by_id: Optional[str] = None
    ):
        """
        Appends an immutable balanced double-entry record to customer_ledger_entries.
        """
        from app.models.customer_ledger import CustomerLedgerEntry as ModelLedgerEntry
        last_entry = db.query(ModelLedgerEntry).filter(
            ModelLedgerEntry.customer_id == customer_id
        ).order_by(ModelLedgerEntry.entry_date.desc(), ModelLedgerEntry.created_at.desc()).first()

        if last_entry:
            prev_balance = Decimal(str(last_entry.running_balance))
        else:
            cust = db.query(Customer).filter(Customer.id == customer_id).first()
            prev_balance = Decimal(str(cust.opening_balance or "0.00")) if cust else Decimal("0.00")

        new_balance = prev_balance + debit - credit
        entry = ModelLedgerEntry(
            customer_id=customer_id,
            entry_date=entry_date,
            entry_type=entry_type,
            reference_id=reference_id,
            reference_number=reference_number,
            description=description,
            debit=debit,
            credit=credit,
            running_balance=new_balance,
            created_by_id=created_by_id,
            is_locked=True
        )
        db.add(entry)
        db.flush()
        return entry

    @staticmethod
    def get_customer_ledger(db: Session, customer_id: str) -> List[CustomerLedgerEntry]:
        customer = db.query(Customer).filter(Customer.id == customer_id).first()
        if not customer:
            raise EntityNotFoundException("Customer", customer_id)

        from app.models.customer_ledger import CustomerLedgerEntry as ModelLedgerEntry
        persisted_entries = db.query(ModelLedgerEntry).filter(
            ModelLedgerEntry.customer_id == customer_id
        ).order_by(ModelLedgerEntry.entry_date.asc(), ModelLedgerEntry.created_at.asc()).all()

        if persisted_entries:
            return [
                CustomerLedgerEntry(
                    date=e.entry_date,
                    type=e.entry_type,
                    reference=e.reference_number or "",
                    description=e.description or "",
                    debit=e.debit,
                    credit=e.credit,
                    running_balance=e.running_balance,
                    created_at=e.created_at,
                    is_locked=e.is_locked
                )
                for e in persisted_entries
            ]
            
        # Invoices
        invoices = db.query(Invoice).filter(
            Invoice.customer_id == customer_id,
            Invoice.status.in_([InvoiceStatus.ISSUED.value, InvoiceStatus.PARTIALLY_PAID.value, InvoiceStatus.PAID.value, InvoiceStatus.OVERDUE.value])
        ).order_by(Invoice.invoice_date.asc(), Invoice.created_at.asc()).all()

        # Payments
        payments = db.query(Payment).filter(
            Payment.customer_id == customer_id
        ).order_by(Payment.payment_date.asc(), Payment.created_at.asc()).all()

        timeline = []
        for inv in invoices:
            timeline.append({
                "date": inv.invoice_date,
                "created_at": inv.created_at,
                "type": "INVOICE",
                "reference": inv.invoice_number,
                "description": f"Invoice issued - {inv.items.__len__()} items",
                "debit": Decimal(str(inv.total_amount)),
                "credit": Decimal("0.00")
            })

        for pay in payments:
            timeline.append({
                "date": pay.payment_date,
                "created_at": pay.created_at,
                "type": "PAYMENT",
                "reference": pay.payment_number,
                "description": f"Payment received via {pay.payment_method}" + (f" (Ref: {pay.reference_number})" if pay.reference_number else ""),
                "debit": Decimal("0.00"),
                "credit": Decimal(str(pay.amount))
            })

        # Sort combined timeline chronologically
        timeline.sort(key=lambda x: (x["date"], x["created_at"]))

        ledger: List[CustomerLedgerEntry] = []
        opening_balance = Decimal(str(customer.opening_balance or "0.00"))

        # First row: Opening Balance carried forward (pre-system balance)
        if opening_balance != Decimal("0.00"):
            from datetime import date as date_type
            ledger.append(CustomerLedgerEntry(
                date=customer.created_at.date(),
                type="OPENING",
                reference="OB",
                description="Opening Balance (pre-system outstanding)",
                debit=opening_balance,
                credit=Decimal("0.00"),
                running_balance=opening_balance
            ))

        running_bal = opening_balance
        for entry in timeline:
            running_bal = running_bal + entry["debit"] - entry["credit"]
            ledger.append(CustomerLedgerEntry(
                date=entry["date"],
                type=entry["type"],
                reference=entry["reference"],
                description=entry["description"],
                debit=entry["debit"],
                credit=entry["credit"],
                running_balance=running_bal,
                created_at=entry.get("created_at")
            ))
        return ledger

    @staticmethod
    def delete_customer(db: Session, customer_id: str, user_id: Optional[str] = None) -> dict:
        customer = db.query(Customer).filter(Customer.id == customer_id).first()
        if not customer:
            raise EntityNotFoundException("Customer", customer_id)

        # 1. Outstanding Balance Check
        _, _, outstanding = CustomerService.get_customer_balances(db, customer_id)
        if outstanding > Decimal("0.01"):
            raise RaisAppException(
                f"Cannot delete customer '{customer.business_name}' because they have an active outstanding balance of ₹{outstanding:,.2f}. Please settle all dues before deleting."
            )
        if outstanding < Decimal("-0.01"):
            raise RaisAppException(
                f"Cannot delete customer '{customer.business_name}' because they have an active credit/advance balance of ₹{abs(outstanding):,.2f}. Please refund or adjust credit before deleting."
            )

        # 2. Historical Accounting Records Check (Invoices & Payments)
        invoice_count = db.query(Invoice).filter(Invoice.customer_id == customer_id).count()
        payment_count = db.query(Payment).filter(Payment.customer_id == customer_id).count()
        if invoice_count > 0 or payment_count > 0:
            raise RaisAppException(
                f"Cannot delete customer '{customer.business_name}' because they have {invoice_count} invoice(s) and {payment_count} payment record(s) on file. For GST and tax audit compliance, accounts with billed transactions cannot be permanently deleted. You can mark them as Inactive."
            )

        cust_code = customer.customer_code
        cust_name = customer.business_name

        # Audit Log
        AuditService.log(
            db=db,
            action=AuditAction.DELETE,
            entity_name="Customer",
            entity_id=customer.id,
            user_id=user_id,
            before_state={"customer_code": cust_code, "business_name": cust_name}
        )

        db.delete(customer)
        db.commit()
        CustomerService.invalidate_alerts_cache()

        return {
            "success": True,
            "message": f"Customer '{cust_name}' ({cust_code}) deleted successfully.",
            "customer_id": customer_id
        }

