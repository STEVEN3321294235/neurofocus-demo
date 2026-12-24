"""Check the MindWave connection and save its raw brainwave data.

Needs only the headset and this computer: no website, no browser. Close the
EEG bridge first, because only one program can hold the COM port.

    python eeg_record.py                          60-second check + blink test
    python eeg_record.py COM5                     same, on a known port
    python eeg_record.py --list                   show the COM ports and stop
    python eeg_record.py --minutes 15 --name P1   record 15 minutes

Two files go into eeg_data/ (never uploaded, never committed):
    ..._raw.csv       elapsed_s, raw      about 512 rows a second
    ..._seconds.csv   one row a second: raw count, contact, attention, 8 bands

`raw` is the headset's own number, not microvolts. `elapsed_s` is when the
computer received the sample, so it can lag the true time slightly.
"""
import argparse
import csv
import os
import re
import statistics
import sys
import time

import eeg_bridge
from eeg_bridge import BAUD_RATE, BT_NOT_ANSWERING, EEG_BAND_NAMES, NO_DATA_PORT_TIMEOUT_SECONDS

RAW_PER_SECOND = 512
GOOD_SIGNAL = 70            # same rule as the website (LAB_RULES.goodSignal)
SILENT_SECONDS = 5          # then reopen the port
CHECK_SECONDS = 60
STILL = range(5, 25)        # blink test windows, in seconds
BLINK = range(30, 40)
FIND_TRIES = 5              # at IEYI the headset often needed 2-3 off/on switches


class Recorder(eeg_bridge.EEGBridge):
    """The bridge's own packet reader, writing to files instead of a browser."""

    def __init__(self):
        super().__init__()
        self.raw = []
        self.sense = None
        self.heard = False

    def on_raw(self, value):
        self.raw.append(value)
        self.heard = True

    def emit_sense(self):
        self.sense = {
            "signal": self.signal_quality,
            "attention": self.attention,
            "meditation": self.meditation,
            "bands": self.bands,
        }
        self.heard = True

    def take_raw(self):
        values, self.raw = self.raw, []
        return values

    def take_sense(self):
        value, self.sense = self.sense, None
        return value


NO_OUTGOING = """No Bluetooth OUTGOING port found, so Windows has not made a data port for the
headset, even if Settings shows it as paired. Remove the headset in Bluetooth
settings, restart the PC, switch the headset on and pair it again."""


def has_outgoing(ports):
    return any(eeg_bridge.bluetooth_port_kind(p.hwid) == "outgoing" for p in ports)


def list_ports():
    ports = list(eeg_bridge.list_ports.comports())
    notes = {"outgoing": "Bluetooth OUTGOING  <- use this one", "incoming": "Bluetooth incoming (never sends data)"}
    for port in ports:
        kind = eeg_bridge.bluetooth_port_kind(port.hwid)
        print(f"  {port.device:8} {notes.get(kind, port.description)}")
    if not has_outgoing(ports):
        print(NO_OUTGOING)


def open_port(port):
    return eeg_bridge.serial.Serial(port, BAUD_RATE, timeout=0.5)


def listen(recorder, conn, seconds):
    """True once a valid headset packet arrives within `seconds`."""
    buffer = bytearray()
    recorder.heard = False
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        buffer.extend(conn.read(256))
        recorder.process_buffer(buffer)
        if recorder.heard:
            return True
    return False


def find_headset(recorder, forced):
    for attempt in range(1, FIND_TRIES + 1):
        ports = [forced] if forced else recorder.get_candidate_ports()
        if not ports:
            print(NO_OUTGOING)
            return None, None
        for port in ports:
            print(f"[try {attempt}/{FIND_TRIES}] {port}: opening (can take 20 seconds)...", flush=True)
            conn = None
            try:
                conn = open_port(port)
                if listen(recorder, conn, NO_DATA_PORT_TIMEOUT_SECONDS):
                    print(f"  {port}: headset data received")
                    return port, conn
                print(f"  {port}: opened, but no headset data. Probably the wrong port.")
            except Exception as error:
                text = str(error)
                if BT_NOT_ANSWERING.search(text):
                    recorder.bt_port_hint = port   # right port: try it first next time
                    print(f"  {port}: headset not answering. Switch it OFF then ON, and check the battery.")
                elif "PermissionError" in text or "Access is denied" in text:
                    print(f"  {port}: in use. Close the EEG bridge and any NeuroSky app.")
                else:
                    print(f"  {port}: {text}")
            if conn:
                conn.close()
    if not forced and not has_outgoing(eeg_bridge.list_ports.comports()):
        print("\n" + NO_OUTGOING)
    return None, None


def record(recorder, port, conn, total, stem, blink_test):
    """Record `total` seconds. Reopens the port after a break and keeps the gap."""
    rows = []
    buffer = bytearray()
    recorder.take_raw()
    recorder.take_sense()
    recorder.bad_packets = 0
    with open(stem + "_raw.csv", "w", newline="") as raw_file, \
            open(stem + "_seconds.csv", "w", newline="") as sec_file:
        raw_out, sec_out = csv.writer(raw_file), csv.writer(sec_file)
        raw_out.writerow(["elapsed_s", "raw"])
        sec_out.writerow(["sec", "clock", "raw_count", "raw_min", "raw_max", "signal",
                          "attention", "meditation", *EEG_BAND_NAMES])
        start = last_data = time.monotonic()
        clock0 = time.time()
        current = []

        def close_seconds(upto):
            nonlocal current
            while len(rows) < min(upto, total):
                sec = len(rows)
                sense = recorder.take_sense() or {}
                bands = sense.get("bands") or {}
                row = {"raw": current, "signal": sense.get("signal"), "bands": bool(bands)}
                low, high = (min(current), max(current)) if current else ("", "")
                sec_out.writerow([sec, time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(clock0 + sec)),
                                  len(current), low, high, sense.get("signal", ""), sense.get("attention", ""),
                                  sense.get("meditation", ""), *[bands.get(n, "") for n in EEG_BAND_NAMES]])
                row["count"], row["span"] = len(current), (high - low if current else 0)
                del row["raw"]
                rows.append(row)
                current = []
                contact = "--" if row["signal"] is None else f"{row['signal']:.0f}"
                print(f"\r  {sec + 1:5d}/{total}s   raw {row['count']:4d}/s   contact {contact:>3}/100   ",
                      end="", flush=True)
                if blink_test and sec + 1 == BLINK.start - 2:
                    print("\n  >>> BLINK HARD once a second, starting NOW")
                if blink_test and sec + 1 == BLINK.stop + 2:
                    print("\n  >>> STOP blinking, sit still")
            raw_file.flush()
            sec_file.flush()

        try:
            while len(rows) < total:
                try:
                    if conn is None:
                        conn = open_port(port)
                        buffer.clear()
                        last_data = time.monotonic()
                    chunk = conn.read(256)
                    now = time.monotonic()
                    close_seconds(int(now - start))
                    recorder.heard = False
                    buffer.extend(chunk)
                    recorder.process_buffer(buffer)
                    values = recorder.take_raw()
                    if len(rows) < total:
                        stamp = f"{now - start:.3f}"
                        raw_out.writerows((stamp, v) for v in values)
                        current.extend(values)
                    if recorder.heard:
                        last_data = now
                    elif now - last_data > SILENT_SECONDS:
                        raise OSError("no data")
                except (OSError, ValueError) as error:   # SerialException is an OSError
                    print(f"\n  Connection lost ({error}). Reconnecting to {port}...", flush=True)
                    if conn:
                        conn.close()
                    conn = None
                    time.sleep(1)
                    close_seconds(int(time.monotonic() - start))
        except KeyboardInterrupt:
            print("\n  Stopped early.")
        finally:
            if conn:
                conn.close()
    print()
    return rows


def report(rows, bad_packets, blink_test):
    n = len(rows)
    if not n:
        print("Nothing recorded.")
        return False
    raw_pct = 100 * sum(r["count"] for r in rows) / (n * RAW_PER_SECOND)
    good = sum((r["signal"] or 0) >= GOOD_SIGNAL for r in rows)
    bands = sum(r["bands"] for r in rows)
    need = -(-2 * n // 3)
    checks = [
        ("Raw data", raw_pct >= 95, f"{raw_pct:.0f}% of {RAW_PER_SECOND}/s (need 95%)"),
        ("Contact", good >= need, f"{good} good seconds of {n} (need {need})"),
        ("8 bands", bands >= 0.9 * n, f"{bands} of {n} seconds (need 90%)"),
    ]
    print("\nRESULT")
    for name, ok, detail in checks:
        print(f"  {'PASS' if ok else 'FAIL'}  {name:9} {detail}")
    if blink_test and n >= BLINK.stop:
        still = statistics.median(rows[i]["span"] for i in STILL)
        blink = statistics.median(rows[i]["span"] for i in BLINK)
        if still:
            print(f"  INFO  Blinks    signal swing {blink / still:.1f}x bigger while blinking (expect clearly above 1)")
    print(f"  INFO  {bad_packets} damaged packets skipped")
    if raw_pct < 5 and good:
        print("  Contact and bands arrive but raw samples do not: this headset is not sending raw data.")
    return all(ok for _, ok, _ in checks)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("port", nargs="?", help="COM port, e.g. COM5 (default: search)")
    parser.add_argument("--minutes", type=float, help="record this long instead of the 60-second check")
    parser.add_argument("--name", default="check", help="nickname or code for the file name, never a real name")
    parser.add_argument("--list", action="store_true", help="show the COM ports and stop")
    args = parser.parse_args()
    if args.list:
        list_ports()
        return 0
    if args.minutes is not None and args.minutes <= 0:
        parser.error("--minutes must be above 0")

    recorder = Recorder()
    port, conn = find_headset(recorder, args.port)
    if not conn:
        print("\nNOT CONNECTED. See the README, section 3.")
        return 1

    total = round(args.minutes * 60) if args.minutes else CHECK_SECONDS
    name = re.sub(r"[^\w-]", "_", args.name)[:30] or "check"
    folder = os.path.join(os.path.dirname(os.path.abspath(__file__)), "eeg_data")
    os.makedirs(folder, exist_ok=True)
    fake = "_FAKE" if port.startswith(("/dev/pts/", "/dev/ttys")) else ""
    stem = os.path.join(folder, f"{name}_{time.strftime('%Y%m%d-%H%M%S')}{fake}")
    print(f"Recording {total} seconds. Sit still. Ctrl+C stops early and keeps the data.")
    rows = record(recorder, port, conn, total, stem, blink_test=args.minutes is None)
    ok = report(rows, recorder.bad_packets, blink_test=args.minutes is None)
    print(f"\nSaved: {stem}_raw.csv\n       {stem}_seconds.csv")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
