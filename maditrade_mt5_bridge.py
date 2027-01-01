#!/usr/bin/env python3
"""
MadiTrade Web — Jembatan Lokal MetaTrader 5 (BACA-SAJA / READ-ONLY).

Tidak ada endpoint atau fungsi untuk membuka, mengubah, atau menutup order.
Hanya mendukung metode GET + autentikasi header `Authorization: Bearer <TOKEN>`.

Kebutuhan:
  - Windows dengan terminal MetaTrader 5 terpasang & login
  - Python 3.9+ dan paket MetaTrader5:
      pip install MetaTrader5

Contoh menjalankan:
  python maditrade_mt5_bridge.py
  python maditrade_mt5_bridge.py --port 8765 --token TOKEN_RAHASIA_ANDA
  python maditrade_mt5_bridge.py --allow-origin https://maditrade.fwh.is
"""

from __future__ import annotations

import argparse
import hmac
import json
import os
import re
import secrets
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlparse

try:
    import MetaTrader5 as mt5  # type: ignore
except ImportError:
    mt5 = None  # Diizinkan null saat cek --help / sintaks di luar Windows


DEFAULT_ALLOWED_ORIGINS = {
    "https://maditrade.fwh.is",
    "http://127.0.0.1:8080",
    "http://localhost:8080",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
}

SYMBOL_RE = re.compile(r"^[A-Za-z0-9._#+\-]{1,32}$")
TF_MAP = {
    "M1": "TIMEFRAME_M1",
    "M3": "TIMEFRAME_M3",
    "M5": "TIMEFRAME_M5",
    "M15": "TIMEFRAME_M15",
    "M30": "TIMEFRAME_M30",
    "H1": "TIMEFRAME_H1",
    "H4": "TIMEFRAME_H4",
    "D1": "TIMEFRAME_D1",
    "W1": "TIMEFRAME_W1",
}

_mt5_lock = threading.Lock()
_bridge_cfg: dict[str, Any] = {
    "token": "",
    "allowed_origins": set(DEFAULT_ALLOWED_ORIGINS),
    "manual_utc_offset_sec": None,
}


def _now_utc_ms() -> int:
    return int(time.time() * 1000)


def _clamp_int(raw: str | None, default: int, lo: int, hi: int) -> int:
    try:
        v = int(raw or default)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, v))


def _ensure_mt5_connected() -> bool:
    if mt5 is None:
        return False
    if mt5.terminal_info() is not None and mt5.account_info() is not None:
        return True
    return bool(mt5.initialize())


def _detect_server_utc_offset_sec() -> tuple[int, str]:
    """
    Hitung offset waktu server broker terhadap UTC (dalam detik).
    Jika --utc-offset-hours diisi, pakai nilai manual.
    """
    manual = _bridge_cfg["manual_utc_offset_sec"]
    if manual is not None:
        return int(manual), "manual"

    if mt5 is None:
        return 0, "auto"

    now_utc = time.time()
    # Cari simbol aktif yang punya tick terbaru agar deteksi akurat
    candidates: list[str] = []
    try:
        syms = mt5.symbols_get() or []
        for s in syms:
            if getattr(s, "visible", False) and getattr(s, "time", 0) > 0:
                candidates.append(s.name)
                if len(candidates) >= 8:
                    break
    except Exception:
        pass

    for sym in candidates:
        try:
            tk = mt5.symbol_info_tick(sym)
            if tk and getattr(tk, "time", 0) > 0:
                raw_diff = float(tk.time) - now_utc
                # Abaikan bila tick terlalu basi (pasar tutup/akhir pekan)
                if -14 * 3600 <= raw_diff <= 16 * 3600:
                    rounded = int(round(raw_diff / 900.0) * 900)  # Kelipatan 15 menit
                    return rounded, "auto"
        except Exception:
            continue

    return 0, "auto"


def _resolve_symbol_info(symbol: str) -> Any | None:
    info = mt5.symbol_info(symbol)
    if info is None:
        return None
    if not info.visible:
        mt5.symbol_select(symbol, True)
        info = mt5.symbol_info(symbol)
    return info


def _build_health() -> dict[str, Any]:
    with _mt5_lock:
        if mt5 is None:
            return {
                "ok": False,
                "connected": False,
                "readOnly": True,
                "error": "Paket MetaTrader5 belum terpasang. Jalankan: pip install MetaTrader5",
            }
        connected = _ensure_mt5_connected()
        term = mt5.terminal_info() if connected else None
        acc = mt5.account_info() if connected else None
        offset_sec, offset_src = _detect_server_utc_offset_sec()
        return {
            "ok": bool(connected and term is not None),
            "connected": bool(connected),
            "readOnly": True,
            "version": "1.0.0",
            "company": getattr(acc, "company", "") if acc else "",
            "server": getattr(acc, "server", "") if acc else "",
            "terminalBuild": getattr(term, "build", None) if term else None,
            "utcOffsetSec": offset_sec,
            "utcOffsetSource": offset_src,
            "serverTimeNowUtcMs": _now_utc_ms(),
        }


def _build_symbols(flt: str, limit: int) -> dict[str, Any]:
    q = flt.strip().lower()
    with _mt5_lock:
        if not _ensure_mt5_connected():
            raise RuntimeError("MT5 belum terhubung.")
        raw = mt5.symbols_get() or []
        out = []
        for s in raw:
            name = str(getattr(s, "name", ""))
            desc = str(getattr(s, "description", ""))
            if q and q not in name.lower() and q not in desc.lower():
                continue
            out.append({
                "name": name,
                "description": desc,
                "digits": int(getattr(s, "digits", 5)),
                "point": float(getattr(s, "point", 0.00001)),
                "spread": int(getattr(s, "spread", 0)),
                "visible": bool(getattr(s, "visible", False)),
                "path": str(getattr(s, "path", "")),
            })
            if len(out) >= limit:
                break
        return {"symbols": out}


def _build_candles(symbol: str, tf: str, count: int) -> dict[str, Any]:
    tf_attr = TF_MAP.get(tf)
    if not tf_attr:
        raise ValueError(f"Timeframe tidak didukung: {tf}")
    with _mt5_lock:
        if not _ensure_mt5_connected():
            raise RuntimeError("MT5 belum terhubung.")
        tf_val = getattr(mt5, tf_attr, None)
        if tf_val is None:
            raise ValueError(f"Konstanta MT5 {tf_attr} tidak tersedia.")
        info = _resolve_symbol_info(symbol)
        if info is None:
            raise ValueError(f"Simbol tidak ditemukan di MT5: {symbol}")
        rates = mt5.copy_rates_from_pos(symbol, tf_val, 0, count)
        if rates is None:
            raise ValueError(f"Gagal mengambil candle {symbol} {tf}: {mt5.last_error()}")
        offset_sec, _ = _detect_server_utc_offset_sec()
        point = float(getattr(info, "point", 0.0) or 0.0)
        n = len(rates)
        dtype_names = getattr(getattr(rates, "dtype", None), "names", None) or ()
        has_spread = "spread" in dtype_names
        candles = []
        for idx, r in enumerate(rates):
            t_utc_ms = int((int(r["time"]) - offset_sec) * 1000)
            spread_pts = float(r["spread"]) if has_spread else 0.0
            candles.append({
                "t": t_utc_ms,
                "o": float(r["open"]),
                "h": float(r["high"]),
                "l": float(r["low"]),
                "c": float(r["close"]),
                "v": float(r["tick_volume"]),
                "s": round(spread_pts * point, 8) if point > 0 else 0.0,
                "closed": idx < (n - 1),
            })
        return {"symbol": symbol, "tf": tf, "candles": candles}


def _build_tick(symbol: str) -> dict[str, Any]:
    with _mt5_lock:
        if not _ensure_mt5_connected():
            raise RuntimeError("MT5 belum terhubung.")
        if _resolve_symbol_info(symbol) is None:
            raise ValueError(f"Simbol tidak ditemukan: {symbol}")
        tk = mt5.symbol_info_tick(symbol)
        if tk is None:
            raise ValueError(f"Tick tidak tersedia untuk {symbol}")
        offset_sec, _ = _detect_server_utc_offset_sec()
        t_ms = int((int(tk.time) - offset_sec) * 1000) if getattr(tk, "time", 0) else _now_utc_ms()
        return {
            "s": symbol,
            "t": t_ms,
            "bid": float(tk.bid),
            "ask": float(tk.ask),
            "last": float(tk.last or tk.bid),
            "volume": float(getattr(tk, "volume", 0) or 0),
        }


def _build_account() -> dict[str, Any]:
    with _mt5_lock:
        if not _ensure_mt5_connected():
            raise RuntimeError("MT5 belum terhubung.")
        acc = mt5.account_info()
        if acc is None:
            raise RuntimeError(f"Gagal membaca akun MT5: {mt5.last_error()}")
        trade_mode = int(getattr(acc, "trade_mode", 0))
        if trade_mode == getattr(mt5, "ACCOUNT_TRADE_MODE_REAL", 2):
            mode = "real"
        elif trade_mode == getattr(mt5, "ACCOUNT_TRADE_MODE_CONTEST", 1):
            mode = "contest"
        else:
            mode = "demo"
        return {
            "login": int(getattr(acc, "login", 0)),
            "name": str(getattr(acc, "name", "")),
            "server": str(getattr(acc, "server", "")),
            "company": str(getattr(acc, "company", "")),
            "currency": str(getattr(acc, "currency", "USD")),
            "balance": float(getattr(acc, "balance", 0.0)),
            "equity": float(getattr(acc, "equity", 0.0)),
            "margin": float(getattr(acc, "margin", 0.0)),
            "freeMargin": float(getattr(acc, "margin_free", 0.0)),
            "leverage": int(getattr(acc, "leverage", 0)),
            "mode": mode,
        }


def _build_positions() -> dict[str, Any]:
    with _mt5_lock:
        if not _ensure_mt5_connected():
            raise RuntimeError("MT5 belum terhubung.")
        raw = mt5.positions_get()
        if raw is None:
            return {"positions": []}
        offset_sec, _ = _detect_server_utc_offset_sec()
        out = []
        for p in raw:
            pos_type = "BUY" if int(getattr(p, "type", 0)) == getattr(mt5, "POSITION_TYPE_BUY", 0) else "SELL"
            out.append({
                "ticket": int(getattr(p, "ticket", 0)),
                "symbol": str(getattr(p, "symbol", "")),
                "type": pos_type,
                "volume": float(getattr(p, "volume", 0.0)),
                "open": float(getattr(p, "price_open", 0.0)),
                "sl": float(getattr(p, "sl", 0.0)) or None,
                "tp": float(getattr(p, "tp", 0.0)) or None,
                "profit": float(getattr(p, "profit", 0.0)),
                "swap": float(getattr(p, "swap", 0.0)),
                "time": int((int(getattr(p, "time", 0)) - offset_sec) * 1000),
                "comment": str(getattr(p, "comment", "")),
            })
        return {"positions": out}


class Mt5BridgeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Jangan pernah mencetak header Authorization / token ke log
        ts = time.strftime("%H:%M:%S")
        sys.stdout.write(f"[{ts}] {self.address_string()} - {fmt % args}\n")
        sys.stdout.flush()

    def _check_origin(self) -> tuple[bool, str]:
        origin = (self.headers.get("Origin") or "").strip().rstrip("/")
        if not origin:
            return True, ""  # Permintaan lokal non-browser (curl / healthcheck)
        allowed = _bridge_cfg["allowed_origins"]
        if "*" in allowed or origin in allowed:
            return True, origin
        return False, origin

    def _set_common_headers(self, origin: str, content_type: str) -> None:
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Vary", "Origin")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send_json(self, status: int, payload: dict[str, Any], origin: str = "") -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._set_common_headers(origin, "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _check_auth(self) -> bool:
        expected = str(_bridge_cfg["token"] or "")
        auth = (self.headers.get("Authorization") or "").strip()
        if not auth.lower().startswith("bearer "):
            return False
        provided = auth[7:].strip()
        return bool(expected) and hmac.compare_digest(expected, provided)

    def do_OPTIONS(self) -> None:  # noqa: N802
        ok_origin, origin = self._check_origin()
        if not ok_origin:
            self._send_json(403, {"ok": False, "error": f"Origin tidak diizinkan: {origin}"}, "")
            return
        self.send_response(204)
        self._set_common_headers(origin, "text/plain; charset=utf-8")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        ok_origin, origin = self._check_origin()
        if not ok_origin:
            self._send_json(403, {"ok": False, "error": f"Origin tidak diizinkan: {origin}"}, "")
            return

        if not self._check_auth():
            self._send_json(401, {"ok": False, "error": "Token Bearer tidak valid."}, origin)
            return

        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        qs = parse_qs(parsed.query)

        try:
            if path == "/v1/health":
                self._send_json(200, _build_health(), origin)
                return

            if path == "/v1/symbols":
                flt = (qs.get("filter") or [""])[0]
                limit = _clamp_int((qs.get("limit") or ["500"])[0], 500, 1, 2000)
                self._send_json(200, _build_symbols(flt, limit), origin)
                return

            if path == "/v1/candles":
                sym = ((qs.get("symbol") or [""])[0]).strip()
                tf = ((qs.get("tf") or ["M15"])[0]).strip().upper()
                count = _clamp_int((qs.get("count") or ["1000"])[0], 1000, 10, 20000)
                if not SYMBOL_RE.match(sym):
                    self._send_json(400, {"ok": False, "error": "Format simbol tidak valid."}, origin)
                    return
                self._send_json(200, _build_candles(sym, tf, count), origin)
                return

            if path == "/v1/tick":
                sym = ((qs.get("symbol") or [""])[0]).strip()
                if not SYMBOL_RE.match(sym):
                    self._send_json(400, {"ok": False, "error": "Format simbol tidak valid."}, origin)
                    return
                self._send_json(200, _build_tick(sym), origin)
                return

            if path == "/v1/account":
                self._send_json(200, _build_account(), origin)
                return

            if path == "/v1/positions":
                self._send_json(200, _build_positions(), origin)
                return

            if path == "/v1/stream":
                raw_syms = (qs.get("symbols") or [""])[0]
                symbols = [s.strip() for s in raw_syms.split(",") if s.strip() and SYMBOL_RE.match(s.strip())][:20]
                if not symbols:
                    self._send_json(400, {"ok": False, "error": "Parameter symbols wajib diisi."}, origin)
                    return
                interval_ms = _clamp_int((qs.get("interval") or ["250"])[0], 250, 100, 5000)
                self._handle_stream(symbols, interval_ms, origin)
                return

            self._send_json(404, {"ok": False, "error": "Endpoint tidak ditemukan (jembatan baca-saja)."}, origin)
        except ValueError as err:
            self._send_json(400, {"ok": False, "error": str(err)}, origin)
        except RuntimeError as err:
            self._send_json(503, {"ok": False, "error": str(err)}, origin)
        except Exception as err:
            self._send_json(500, {"ok": False, "error": f"Galat internal: {err}"}, origin)

    def _handle_stream(self, symbols: list[str], interval_ms: int, origin: str) -> None:
        self.send_response(200)
        self._set_common_headers(origin, "application/x-ndjson; charset=utf-8")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        sleep_sec = interval_ms / 1000.0
        last_sent: dict[str, tuple[int, float, float]] = {}
        last_hb = 0.0

        def write_obj(obj: dict[str, Any]) -> None:
            line = (json.dumps(obj, separators=(",", ":")) + "\n").encode("utf-8")
            self.wfile.write(line)
            self.wfile.flush()

        try:
            # Kirim heartbeat pembuka segera agar klien tahu stream aktif
            write_obj({"hb": 1, "t": _now_utc_ms()})
            last_hb = time.monotonic()

            while True:
                now_mono = time.monotonic()
                with _mt5_lock:
                    if not _ensure_mt5_connected():
                        time.sleep(1.0)
                        continue
                    offset_sec, _ = _detect_server_utc_offset_sec()
                    ticks_out = []
                    for sym in symbols:
                        if _resolve_symbol_info(sym) is None:
                            continue
                        tk = mt5.symbol_info_tick(sym)
                        if tk is None:
                            continue
                        t_ms = int((int(tk.time) - offset_sec) * 1000) if getattr(tk, "time", 0) else _now_utc_ms()
                        bid = float(tk.bid)
                        ask = float(tk.ask)
                        sig = (t_ms, bid, ask)
                        if last_sent.get(sym) != sig:
                            last_sent[sym] = sig
                            ticks_out.append({
                                "s": sym,
                                "t": t_ms,
                                "bid": bid,
                                "ask": ask,
                                "last": float(tk.last or bid),
                            })
                for item in ticks_out:
                    write_obj(item)

                if now_mono - last_hb >= 5.0:
                    write_obj({"hb": 1, "t": _now_utc_ms()})
                    last_hb = now_mono

                time.sleep(sleep_sec)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            return


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="MadiTrade Web — Jembatan Lokal MetaTrader 5 (Baca-Saja)")
    p.add_argument("--host", default="127.0.0.1", help="Alamat bind (default: 127.0.0.1). Gunakan 0.0.0.0 hanya di Wi-Fi tepercaya.")
    p.add_argument("--port", type=int, default=8765, help="Port server (default: 8765).")
    p.add_argument("--token", default=os.environ.get("MADITRADE_MT5_TOKEN", ""), help="Token Bearer rahasia (opsional: otomatis dibuat jika kosong).")
    p.add_argument("--allow-origin", action="append", default=[], help="Tambahkan origin CORS yang diizinkan (bisa dipakai berulang).")
    p.add_argument("--utc-offset-hours", type=float, default=None, help="Override manual offset jam server MT5 terhadap UTC (bila auto salah).")
    return p.parse_args()


def main() -> int:
    args = parse_args()

    if mt5 is None:
        print("[ERROR] Paket Python 'MetaTrader5' belum terpasang.")
        print("        Jalankan: pip install MetaTrader5")
        print("        (Pastikan dijalankan di Windows yang sudah terpasang terminal MT5.)")
        return 1

    token = args.token.strip()
    generated = False
    if not token:
        token = secrets.token_hex(24)
        generated = True

    allowed = set(DEFAULT_ALLOWED_ORIGINS)
    for o in args.allow_origin:
        clean = o.strip().rstrip("/")
        if clean:
            allowed.add(clean)

    _bridge_cfg["token"] = token
    _bridge_cfg["allowed_origins"] = allowed
    _bridge_cfg["manual_utc_offset_sec"] = int(args.utc_offset_hours * 3600) if args.utc_offset_hours is not None else None

    if not mt5.initialize():
        print(f"[WARN] MT5 belum langsung terhubung saat start: {mt5.last_error()}")
        print("       Buka aplikasi MetaTrader 5 & login akun demo/real Anda.")
    else:
        acc = mt5.account_info()
        print(f"[OK] Terhubung ke MT5: {getattr(acc, 'company', '')} · {getattr(acc, 'server', '')}")

    server = ThreadingHTTPServer((args.host, args.port), Mt5BridgeHandler)
    print("=" * 64)
    print("  MadiTrade MT5 Bridge (BACA-SAJA / READ-ONLY)")
    print(f"  Alamat : http://{args.host}:{args.port}")
    print(f"  Origin : {', '.join(sorted(allowed))}")
    if generated:
        print(f"  Token  : {token}   (otomatis dibuat — salin ke Pengaturan MT5)")
    else:
        print("  Token  : [menggunakan token dari --token / MADITRADE_MT5_TOKEN]")
    if args.host == "0.0.0.0":
        print("  [PERINGATAN] Bind 0.0.0.0 membuka akses ke jaringan LAN. Gunakan hanya di Wi-Fi pribadi.")
    print("  Tekan Ctrl+C untuk berhenti.")
    print("=" * 64)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[INFO] Menghentikan jembatan MT5…")
    finally:
        server.server_close()
        try:
            mt5.shutdown()
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
