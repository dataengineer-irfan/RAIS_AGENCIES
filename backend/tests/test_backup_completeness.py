import gzip
import json
from fastapi.testclient import TestClient
from app.main import app
from app.api.backup import get_backup_export_user
from app.api.deps import get_current_user
from app.models.user import User


def test_backup_export_includes_vendor_and_ledger_tables(db):
    admin = db.query(User).filter(User.username == "admin").first()
    app.dependency_overrides[get_current_user] = lambda: admin
    app.dependency_overrides[get_backup_export_user] = lambda: admin
    client = TestClient(app)
    try:
        r = client.get("/api/backup/export")
        assert r.status_code == 200
        payload = json.loads(gzip.decompress(r.content).decode("utf-8"))
        tables = set(payload["tables"].keys())
        expected = {
            "customers",
            "categories",
            "products",
            "orders",
            "order_items",
            "quotations",
            "quotation_items",
            "invoices",
            "invoice_items",
            "payments",
            "payment_allocations",
            "customer_ledger_entries",
            "stock_movements",
            "purchases",
            "purchase_items",
            "vendor_payments",
            "contra_settlements",
            "purchase_returns",
            "product_aliases",
            "purchase_price_history",
            "audit_logs",
            "system_settings",
            "document_sequences",
            "users",
        }
        assert expected.issubset(tables)

        r_status = client.get("/api/backup/status")
        assert r_status.status_code == 200
        counts = r_status.json()["table_counts"]
        assert "purchases" in counts
        assert "vendor_payments" in counts
    finally:
        app.dependency_overrides.clear()
