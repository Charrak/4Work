"""Mailversand verbindet fest über IPv4 (Docker auf Oracle Cloud hat oft kein IPv6) und meldet Fehler verständlich."""
import socket

from app.services import mailer


def test_ipv4_resolution_and_timeout_message(monkeypatch):
    calls = []

    def fake_gai(host, port, family=0, type=0, *a):
        calls.append(family)
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("203.0.113.5", port))]

    def fake_conn(addr, timeout=None, source_address=None):
        assert addr == ("203.0.113.5", 587)
        raise TimeoutError("timed out")

    monkeypatch.setattr(mailer.socket, "getaddrinfo", fake_gai)
    monkeypatch.setattr(mailer.socket, "create_connection", fake_conn)
    cfg = mailer.MailConfig("smtp.gmail.com", 587, "u@gmail.com", "pw", "u@gmail.com", "Dienstplan", "app")
    ok, msg = mailer.send_mail_detail("x@example.de", "t", "b", cfg)
    assert not ok and calls == [socket.AF_INET] and "465" in msg
