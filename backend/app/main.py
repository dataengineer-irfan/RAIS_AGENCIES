from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.encoders import jsonable_encoder
from app.core.config import settings
from app.core.database import engine, Base, SessionLocal
import app.models  # Ensures all models are registered in Base
from app.api import auth, customers, catalogue, quotations, orders, invoices, payments, inventory, reports, audit, ai, analytics, backup, executive, vendors, purchases, price_intelligence, vendor_accounting, customer_returns
from app.core.exceptions import RaisAppException

# Safe schema initialization & migrations on startup
try:
    Base.metadata.create_all(bind=engine)
    from sqlalchemy import text as _text
    with engine.connect() as _conn:
        _conn.execute(_text("ALTER TABLE products ADD COLUMN IF NOT EXISTS purchase_cost NUMERIC(12,2) NULL"))
        _conn.execute(_text("ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100) NULL"))
        _conn.execute(_text("ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS supplier_invoice_number VARCHAR(100) NULL"))
        _conn.execute(_text("ALTER TABLE customers ADD COLUMN IF NOT EXISTS party_type VARCHAR(20) NOT NULL DEFAULT 'CUSTOMER'"))
        _conn.execute(_text("ALTER TABLE customers ADD COLUMN IF NOT EXISTS payment_terms VARCHAR(100) NULL"))
        _conn.execute(_text("ALTER TABLE customers ADD COLUMN IF NOT EXISTS preferred_payment_method VARCHAR(50) NULL"))
        _conn.execute(_text("ALTER TABLE customers ADD COLUMN IF NOT EXISTS opening_payable_balance NUMERIC(12,2) NOT NULL DEFAULT 0.00"))
        _conn.execute(_text("ALTER TABLE purchases ADD COLUMN IF NOT EXISTS attachment_name VARCHAR(255) NULL"))
        _conn.execute(_text("ALTER TABLE purchases ADD COLUMN IF NOT EXISTS attachment_mime VARCHAR(100) NULL"))
        _conn.execute(_text("ALTER TABLE purchases ADD COLUMN IF NOT EXISTS attachment_data TEXT NULL"))
        _conn.execute(_text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS walkin_name VARCHAR(150) NULL"))
        _conn.execute(_text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS walkin_phone VARCHAR(30) NULL"))
        _conn.execute(_text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS walkin_address VARCHAR(255) NULL"))
        _conn.execute(_text("CREATE INDEX IF NOT EXISTS ix_invoices_walkin_phone ON invoices (walkin_phone)"))
        _conn.execute(_text("ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS combo_group_id VARCHAR(36) NULL"))
        _conn.execute(_text("ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS combo_label VARCHAR(150) NULL"))
        _conn.execute(_text("ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS combo_qty NUMERIC(10,2) NULL"))
        _conn.execute(_text("CREATE INDEX IF NOT EXISTS ix_invoice_items_combo_group_id ON invoice_items (combo_group_id)"))
        _conn.commit()
    _startup_db = SessionLocal()
    try:
        from app.services.customer_service import CustomerService
        CustomerService.consolidate_duplicate_parties(_startup_db)
    finally:
        _startup_db.close()
except Exception as _init_err:
    import logging
    logging.warning(f"Startup database schema check deferred: {_init_err}")

app = FastAPI(
    title=settings.PROJECT_NAME,
    description="Production-Grade Business Management & Billing Platform for RAIS Agencies",
    version="1.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json"
)

# CORS middleware for frontend communication
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Exception handlers with guaranteed CORS headers
def _get_cors_headers(request: Request):
    origin = request.headers.get("origin")
    headers = {
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS, PATCH",
        "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Origin, X-Requested-With",
    }
    if origin:
        headers["Access-Control-Allow-Origin"] = origin
        headers["Access-Control-Allow-Credentials"] = "true"
    else:
        headers["Access-Control-Allow-Origin"] = "*"
    return headers

@app.exception_handler(RaisAppException)
async def rais_exception_handler(request: Request, exc: RaisAppException):
    content = exc.detail if isinstance(exc.detail, (dict, list, str, int, float, bool)) else str(exc.detail)
    if isinstance(content, dict):
        body = content
        if "message" not in body and "detail" in body:
            body["message"] = str(body["detail"])
    elif isinstance(content, list):
        body = {"detail": content, "message": ", ".join(str(x) for x in content)}
    else:
        body = {"detail": str(content), "message": str(content)}
    return JSONResponse(
        status_code=exc.status_code,
        content=jsonable_encoder(body),
        headers=_get_cors_headers(request)
    )

@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    import logging
    logging.exception(f"Unhandled Server Error: {exc}")
    detail_msg = str(exc) if settings.ENVIRONMENT != "production" else "Internal server error occurred."
    return JSONResponse(
        status_code=500,
        content=jsonable_encoder({"detail": detail_msg, "message": str(exc)}),
        headers=_get_cors_headers(request)
    )

# Include API Routers
app.include_router(auth.router, prefix="/api")
app.include_router(customers.router, prefix="/api")
app.include_router(catalogue.router, prefix="/api")
app.include_router(inventory.router, prefix="/api")
app.include_router(quotations.router, prefix="/api")
app.include_router(orders.router, prefix="/api")
app.include_router(invoices.router, prefix="/api")
app.include_router(payments.router, prefix="/api")
app.include_router(reports.router, prefix="/api")
app.include_router(audit.router, prefix="/api")
app.include_router(ai.router, prefix="/api")
app.include_router(analytics.router, prefix="/api")
app.include_router(backup.router, prefix="/api")
app.include_router(executive.router, prefix="/api")
app.include_router(vendors.router, prefix="/api/vendors", tags=["Vendors"])
app.include_router(purchases.router, prefix="/api/purchases", tags=["Purchases"])
app.include_router(price_intelligence.router, prefix="/api/price-intelligence", tags=["Price Intelligence"])
app.include_router(vendor_accounting.router, prefix="/api/vendor-accounting", tags=["Vendor Accounting"])
app.include_router(customer_returns.router, prefix="/api")

@app.get("/")
def root():
    return {
        "status": "online",
        "project": settings.PROJECT_NAME,
        "company": settings.COMPANY_NAME,
        "location": settings.COMPANY_ADDRESS,
        "docs": "/api/docs"
    }

@app.get("/health")
@app.get("/api/health")
@app.get("/api/v1/health")
def health_check():
    return {
        "status": "healthy",
        "service": "rais-backend",
        "uptime": "active",
        "environment": settings.ENVIRONMENT
    }
