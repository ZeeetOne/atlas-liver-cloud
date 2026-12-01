import base64
import json
from unittest.mock import MagicMock

import pytest

import main

SUB = "projects/p/subscriptions/worker-sub"


def make_event(payload=None, raw=None):
    if raw is None:
        raw = base64.b64encode(json.dumps(payload).encode()).decode()
    event = MagicMock()
    event.data = {"message": {"data": raw}}
    return event


@pytest.fixture
def clients(monkeypatch):
    monkeypatch.setenv("GCP_PROJECT", "p")
    monkeypatch.setenv("WORKER_SUBSCRIPTION", SUB)
    db, sub = MagicMock(), MagicMock()
    doc = db.collection.return_value.document.return_value
    doc.get.return_value.exists = False
    monkeypatch.setattr(main, "_get_firestore", lambda: db)
    monkeypatch.setattr(main, "_get_subscriber", lambda: sub)
    return db, doc, sub


def test_should_pause_values():
    assert main.should_pause({"costAmount": 85000, "budgetAmount": 85000}) is True
    assert main.should_pause({"costAmount": 84999.9, "budgetAmount": 85000}) is False
    assert main.should_pause({}) is False
    assert main.should_pause({"costAmount": "x", "budgetAmount": 1}) is False


def test_over_budget_pauses_and_switches_to_pull(clients):
    db, doc, sub = clients
    main.killswitch(make_event({"costAmount": 90000, "budgetAmount": 85000, "currencyCode": "IDR"}))
    db.collection.assert_called_with("config")
    db.collection.return_value.document.assert_called_with("service")
    doc.set.assert_called_once()
    data = doc.set.call_args.args[0]
    assert data["paused"] is True
    assert "90000" in data["reason"] and "IDR" in data["reason"]
    assert "paused_at" in data
    sub.modify_push_config.assert_called_once()
    kwargs = sub.modify_push_config.call_args.kwargs
    assert kwargs["subscription"] == SUB
    assert not kwargs["push_config"].push_endpoint


def test_under_budget_does_nothing(clients):
    db, doc, sub = clients
    main.killswitch(make_event({"costAmount": 100, "budgetAmount": 85000}))
    doc.set.assert_not_called()
    sub.modify_push_config.assert_not_called()


def test_already_paused_is_idempotent(clients):
    db, doc, sub = clients
    doc.get.return_value.exists = True
    doc.get.return_value.to_dict.return_value = {"paused": True}
    main.killswitch(make_event({"costAmount": 90000, "budgetAmount": 85000}))
    doc.set.assert_not_called()
    sub.modify_push_config.assert_not_called()


@pytest.mark.parametrize("raw", ["!!!notbase64", base64.b64encode(b"not json").decode(), "", None])
def test_malformed_payload_returns_quietly(clients, raw):
    db, doc, sub = clients
    event = make_event(raw=raw if raw is not None else "")
    if raw is None:
        event.data = {}
    main.killswitch(event)
    doc.set.assert_not_called()
    sub.modify_push_config.assert_not_called()


def test_missing_env_logs_and_returns(clients, monkeypatch):
    db, doc, sub = clients
    monkeypatch.delenv("WORKER_SUBSCRIPTION")
    main.killswitch(make_event({"costAmount": 90000, "budgetAmount": 85000}))
    doc.set.assert_not_called()
    sub.modify_push_config.assert_not_called()


def test_firestore_client_uses_database_env(monkeypatch):
    from google.cloud import firestore

    seen = {}
    monkeypatch.setattr(firestore, "Client", lambda **kw: seen.update(kw))
    monkeypatch.setenv("GCP_PROJECT", "p")
    monkeypatch.delenv("FIRESTORE_DATABASE", raising=False)
    main._get_firestore()
    assert seen == {"project": "p", "database": "(default)"}
    monkeypatch.setenv("FIRESTORE_DATABASE", "atlas-db")
    main._get_firestore()
    assert seen == {"project": "p", "database": "atlas-db"}
