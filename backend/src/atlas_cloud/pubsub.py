"""Helpers for Pub/Sub push request bodies."""


def push_attributes(body: object) -> dict:
    """Return ``message.attributes`` of a push body, or ``{}`` if malformed."""
    if not isinstance(body, dict):
        return {}
    message = body.get("message")
    attributes = message.get("attributes") if isinstance(message, dict) else None
    return attributes if isinstance(attributes, dict) else {}


def push_object_id(body: object) -> str | None:
    object_id = push_attributes(body).get("objectId")
    return object_id if isinstance(object_id, str) else None
