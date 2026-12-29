#!/usr/bin/env python3
"""Sends to Lifestrand the notes that Claude Code writes at the end of the work done on the servers at home.

Only those two or three sentences leave this computer, and only when something was changed
on a server of the local network over SSH: never the chats, the commands or their results.

  lifestrand-notes.py install http://ADDRESS:PORT [words to leave out, separated by commas] [key]
  lifestrand-notes.py            sends what is new (this is what runs every hour)
  lifestrand-notes.py show       only shows what would be sent
  lifestrand-notes.py uninstall
"""
import datetime as dt
import glob
import hashlib
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

FOLDER = os.path.expanduser("~/Library/Application Support/Lifestrand")
PROGRAM, SETTINGS, STATE = (os.path.join(FOLDER, n) for n in ("lifestrand-notes.py", "settings.json", "state.json"))
LABEL = "app.lifestrand.notes"
AGENT = os.path.expanduser(f"~/Library/LaunchAgents/{LABEL}.plist")
CHATS = os.path.expanduser("~/.claude/projects/*/*.jsonl")

HOME_SERVER = re.compile(r"\bssh\b[^|;&]*?\b[\w-]+@(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|[\w-]+\.(local|lan|home)\b)")
CHANGES = re.compile(
    r"\b(pct|qm)\s+(set|create|destroy|resize|clone|restore|migrate|rollback|move)|pvesh\s+(set|create|delete)|pveum\s"
    r"|\bapt(-get)?\s+(-\S+\s+)*(install|upgrade|full-upgrade|dist-upgrade|remove|purge|autoremove)"
    r"|systemctl\s+(-\S+\s+)*(restart|enable|disable|stop|start|mask|unmask|reload)"
    r"|\bzpool\s+(create|destroy|add|attach|detach|replace|set|import|export|upgrade)|\bzfs\s+(create|destroy|set|rename)"
    r"|docker\s+(compose\s+)?(up|down|rm|rmi|restart|stop|start|pull|run)|sysctl\s+-w|swapoff|sed\s+-i|tee\s+(-a\s+)?/"
    r"|>>?\s*/(etc|root|usr|var|opt|mnt)|\b(rm|mv|cp|chmod|chown|mkdir)\s+(-\S+\s+)*/|\breboot\b|update-initramfs")
# what the notes say when in the end nothing was touched
NOTHING = re.compile(r"non ho (modificato|cambiato|toccato) (niente|nulla)|ho solo letto|(nothing was|i have not|i haven't|didn't) (changed?|modif)", re.I)
SECRET = re.compile(r"\b(?=\w*\d)(?=\w*[A-Za-z])[\w+/=-]{28,}")


TEMPORARY = re.compile(r"(\b(rm|mv|cp|chmod|mkdir)\s+(-\S+\s+)*|(>>?|tee)\s*)(/tmp|/dev|/var/tmp|/root/\.)\S*")


def on_the_server(command):
    """What a command runs on the server, without what it does here or with temporary files."""
    names = re.findall(r"\b(\w+)=[\"']?ssh\b[^\"'\n;]*@", command) if HOME_SERVER.search(command) else []
    starts = [m.end() for m in HOME_SERVER.finditer(command)] + [m.end() for n in names for m in re.finditer(r"\$\{?" + n + r"\b\}?", command)]
    parts = []
    for start in starts:
        rest = re.sub(r"^[\w.:-]*\s*", "", command[start:], count=1)
        here = re.match(r"[^\n]*?<<-?\s*[\"']?(\w+)[\"']?[^\n]*\n(.*?)\n\1\b", rest, re.S)
        if here:
            parts.append(here[2])
        elif rest[:1] in ("'", '"'):
            parts.append(re.match(r"'[^']*'?|\"(\\.|[^\"\\])*\"?", rest, re.S)[0])
        else:
            parts.append(re.split(r"[\n;|&]", rest, maxsplit=1)[0])
    return TEMPORARY.sub("", "\n".join(parts))


def load(path, otherwise):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return otherwise


def save(path, data):
    with open(os.open(path + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(path + ".tmp", path)


def read_chat(path, known):
    """Reads what was added to a chat since the last time: they can be hundreds of megabytes."""
    if os.path.getsize(path) < known.get("read", 0):
        known = {}
    chat = {"read": 0, "changes": 0, "time": "", "notes": [], **known}
    with open(path, "rb") as f:
        f.seek(chat["read"])
        for line in f:
            if not line.endswith(b"\n"):
                break  # it's still being written
            chat["read"] += len(line)
            if b'"tool_use"' not in line:
                continue
            try:
                entry = json.loads(line)
                content = entry["message"]["content"]
            except (ValueError, KeyError, TypeError):
                continue
            chat["time"] = entry.get("timestamp") or chat["time"]
            for part in content if isinstance(content, list) else ():
                if not isinstance(part, dict) or part.get("type") != "tool_use" or not isinstance(part.get("input"), dict):
                    continue
                command, recap = part["input"].get("command"), part["input"].get("recap")
                if isinstance(command, str) and CHANGES.search(on_the_server(command)):
                    chat["changes"] += 1
                if str(part.get("name")).endswith("wrap_up") and isinstance(recap, str):
                    if chat["changes"] and chat["time"] and not NOTHING.search(recap):
                        chat["notes"].append([chat["time"], recap])
                    chat["changes"] = 0
    return chat


def collect(settings, state):
    leave_out = [w.lower() for w in settings.get("leave_out", [])]
    chats, notes = {}, {}
    for path in glob.glob(CHATS):
        if any(w in path.lower() for w in leave_out):
            continue
        try:
            chats[path] = read_chat(path, state.get("chats", {}).get(path, {}))
        except OSError:
            continue
        for time, text in chats[path]["notes"]:
            if any(w in text.lower() for w in leave_out):
                continue
            text = SECRET.sub("•••", text)
            key = hashlib.sha256(text.encode()).hexdigest()[:24]  # copies of a chat have the same notes
            when = int(dt.datetime.fromisoformat(time.replace("Z", "+00:00")).timestamp())
            if key not in notes or when < notes[key]["time"]:
                notes[key] = {"id": key, "time": when, "text": text}
    return chats, sorted(notes.values(), key=lambda n: n["time"])


def send(settings):
    state = load(STATE, {})
    state["chats"], notes = collect(settings, state)
    body = json.dumps({"notes": notes}, ensure_ascii=False).encode()
    sent = hashlib.sha256(body).hexdigest()
    if state.get("sent") != sent:
        request = urllib.request.Request(settings["address"] + "/api/integrations-upload?name=claude_code", data=body, method="POST",
                                         headers={"Origin": settings["address"], "Content-Type": "application/octet-stream",
                                                  **({"Authorization": "Bearer " + settings["key"]} if settings.get("key") else {})})
        with urllib.request.urlopen(request, timeout=60) as response:
            if json.load(response).get("started"):
                state["sent"] = sent
                print(f"{len(notes)} notes sent")
            else:
                print("Lifestrand is busy, the notes will be sent in an hour")
    save(STATE, state)


def launchctl(*arguments):
    return subprocess.run(["launchctl", *arguments], capture_output=True).returncode


def install(address, words="", key=""):
    parts = urllib.parse.urlsplit(address)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        sys.exit("The address has to be like http://ADDRESS:PORT")
    os.makedirs(FOLDER, mode=0o700, exist_ok=True)
    os.makedirs(os.path.dirname(AGENT), exist_ok=True)
    if os.path.realpath(__file__) != os.path.realpath(PROGRAM):
        shutil.copyfile(__file__, PROGRAM)
    settings = {"address": f"{parts.scheme}://{parts.netloc}", "leave_out": [w.strip() for w in words.split(",") if w.strip()], "key": key}
    save(SETTINGS, settings)
    if os.path.exists(STATE):
        os.remove(STATE)
    print("Reading the chats, it can take a minute…", flush=True)
    send(settings)
    # sent once more by the hourly program: macOS may ask whether it can use the local network
    save(STATE, {k: v for k, v in load(STATE, {}).items() if k != "sent"})
    with open(AGENT, "wb") as f:
        plistlib.dump({"Label": LABEL, "ProgramArguments": [sys.executable, PROGRAM], "StartInterval": 3600, "RunAtLoad": True,
                       "ProcessType": "Background", "LowPriorityIO": True}, f)
    user = f"gui/{os.getuid()}"
    launchctl("bootout", f"{user}/{LABEL}")
    if launchctl("bootstrap", user, AGENT):
        sys.exit("The notes were sent, but the hourly update could not be turned on")
    print("Done: from now on it runs by itself every hour")


def uninstall():
    launchctl("bootout", f"gui/{os.getuid()}/{LABEL}")
    for path in (AGENT, PROGRAM, SETTINGS, STATE):
        if os.path.exists(path):
            os.remove(path)
    print("Removed")


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else "send"
    settings = load(SETTINGS, {})
    try:
        if what == "install" and len(sys.argv) in (3, 4, 5):
            install(*sys.argv[2:])
        elif what == "uninstall":
            uninstall()
        elif what == "show":
            if len(sys.argv) > 2:
                settings["leave_out"] = sys.argv[2].split(",")
            for note in collect(settings, {})[1]:
                print(dt.datetime.fromtimestamp(note["time"]).strftime("%Y-%m-%d %H:%M"), note["text"], "\n")
        elif what == "send" and settings:
            send(settings)
        else:
            sys.exit(__doc__)
    except urllib.error.HTTPError as e:
        if e.code == 401:
            sys.exit("Lifestrand has a password: open Claude Code in Import/Integrations and run the new command")
        sys.exit(f"Lifestrand refused the notes: {e}")
    except OSError as e:
        sys.exit(f"Lifestrand is not responding: {e}")


if __name__ == "__main__":
    main()
