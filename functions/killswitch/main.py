"""Budget kill switch: pause the service when actual cost reaches the budget.

Triggered by Cloud Billing budget notifications on Pub/Sub topic `atlas-budget`.
Standalone: must not import backend packages.
"""

import base64
import json
import logging
import os
from datetime import datetime, timezone

import functions_framework

logger = logging.getLogger(__name__)


def _get_firestore():
    from google.cloud import firestore

    return firestore.Client(
        project=os.environ["GCP_PROJECT"],
        database=os.environ.get("FIRESTORE_DATABASE", "(default)"),
    )


def _get_subscriber():
    from google.cloud import pubsub_v1

    return pubsub_v1.SubscriberClient()


def should_pause(payload: dict) -> bool:
    """True when the budget notification reports cost >= budget."""
    try:
        return float(payload["costAmount"]) >= float(payload["budgetAmount"])
    except (KeyError, TypeError, ValueError):
        return False


def _decode(cloud_event) -> dict | None:
    try:
        raw = cloud_event.data["message"]["data"]
        payload = json.loads(base64.b64decode(raw, validate=True).decode("utf-8"))
    except Exception:
        logger.exception("malformed budget notification; ignoring")
        return None
    if not isinstance(payload, dict):
        logger.error("budget notification is not a JSON object; ignoring")
        return None
    return payload


@functions_framework.cloud_event
def killswitch(cloud_event) -> None:
    payload = _decode(cloud_event)
    if payload is None or not should_pause(payload):
        return

    project = os.environ.get("GCP_PROJECT")
    subscription = os.environ.get("WORKER_SUBSCRIPTION")
    if not project or not subscription:
        logger.error("GCP_PROJECT and WORKER_SUBSCRIPTION must be set")
        return

    doc = _get_firestore().collection("config").document("service")
    snap = doc.get()
    if snap.exists and (snap.to_dict() or {}).get("paused", False):
        logger.info("service already paused; nothing to do")
        return

    reason = (
        f"budget exceeded: {payload['costAmount']} >= {payload['budgetAmount']} "
        f"{payload.get('currencyCode', '')}"
    ).strip()
    from google.cloud import pubsub_v1

    _get_subscriber().modify_push_config(
        subscription=subscription, push_config=pubsub_v1.types.PushConfig()
    )
    doc.set(
        {"paused": True, "paused_at": datetime.now(timezone.utc), "reason": reason},
        merge=True,
    )
    logger.warning("service paused: %s", reason)
