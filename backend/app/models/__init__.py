"""Import every model so SQLAlchemy metadata and Alembic autogenerate see them."""

from app.db.base import Base
from app.models.media import StoredImage
from app.models.notification import Notice, Subscription
from app.models.activity import (
    Activity,
    ActivityCheckin,
    ActivitySignup,
    Photo,
)
from app.models.content import Article, ArticleScope
from app.models.connection import AlumniConnection, AlumniMessage
from app.models.organization import (
    ClassAdministrator,
    DirectoryPermission,
    Membership,
    Organization,
)
from app.models.relay import Relay, RelayField, RelayResponse
from app.models.user import User

__all__ = [
    "Base", "StoredImage", "Notice", "Subscription",
    "User",
    "Organization",
    "Membership",
    "ClassAdministrator",
    "DirectoryPermission",
    "AlumniConnection",
    "AlumniMessage",
    "Activity",
    "ActivitySignup",
    "ActivityCheckin",
    "Photo",
    "Article",
    "ArticleScope",
    "Relay",
    "RelayField",
    "RelayResponse",
]
