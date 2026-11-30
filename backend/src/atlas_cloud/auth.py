"""Verification of Pub/Sub push OIDC tokens."""

from google.auth.transport import requests as ga_requests
from google.oauth2 import id_token

_REQUEST = ga_requests.Request()  # reused so its HTTP session / cert cache is shared


def verify_push_token(authorization: str | None, audience: str, allowed_emails: list[str]) -> None:
    """Raise PermissionError unless the Bearer token is a valid Google OIDC token
    for ``audience`` issued to one of ``allowed_emails``."""
    if not authorization:
        raise PermissionError("Missing Authorization header")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise PermissionError("Authorization must be a Bearer token")
    try:
        claims = id_token.verify_oauth2_token(token.strip(), _REQUEST, audience=audience)
    except Exception as exc:
        raise PermissionError(f"Invalid token: {exc}") from exc
    if not claims.get("email_verified"):
        raise PermissionError("Email not verified")
    if claims.get("email") not in allowed_emails:
        raise PermissionError("Email not allowed")
