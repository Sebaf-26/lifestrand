"""Scarica le novità dalle altre app di casa e le importa in Timelinize: tutto di notte, le più leggere anche di giorno.

Usa solo la libreria standard. Le chiavi si scrivono nella pagina Integrazioni e non
finiscono mai nei log.

  python sync.py        resta acceso e parte da solo
  python sync.py ora    fa un giro subito ed esce
"""
import base64
import datetime as dt
import hashlib
import http.client
import io
import json
import mimetypes
import os
import random
import re
import shutil
import secrets
import socket
import ssl
import sys
import tempfile
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ENV = os.environ.get
USCITA = ENV("CARTELLA_USCITA", "/sync")            # dove scrive questo servizio
INGRESSO = ENV("CARTELLA_TIMELINIZE", "/imports/sincronizzati")  # la stessa, vista da Timelinize
STATO = os.path.join(USCITA, "stato.json")
CONFIG = os.path.join(ENV("CARTELLA_CONFIGURAZIONE", "/config"), "integrazioni.json")  # non visibile a Timelinize
RISULTATI = os.path.join(USCITA, "risultati.json")
CHIAVE = os.path.join(USCITA, ".chiave")              # apre a questo servizio le poche funzioni che usa (tlzapp/access.go)
PORTA = 8080                                        # solo per Timelinize, non esposta
UTC = dt.timezone.utc
SOVRAPPOSIZIONE = dt.timedelta(days=7)              # si ripassa sempre l'ultima settimana
UNICI = ("filename", "timestamp", "latlon", "classification_name", "data")


def log(*parole):
    print(dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"), *parole, flush=True)


def richiesta(url, chiave=None, corpo=None, intestazioni=None, attesa=120, metodo=None):
    h = {"Accept": "application/json", **(intestazioni or {})}
    if chiave:
        h["Authorization"] = "Bearer " + chiave
    dati = None
    if corpo is not None:
        dati, h["Content-Type"] = json.dumps(corpo).encode(), "application/json"
    r = urllib.request.Request(url, data=dati, headers=h, method=metodo)
    try:
        with urllib.request.urlopen(r, timeout=attesa) as risposta:
            testo = risposta.read()
            return (json.loads(testo) if testo.strip() else None), risposta.headers
    except urllib.error.HTTPError as e:
        motivo = e.read().decode(errors="replace")
        try:
            motivo = json.loads(motivo)["message"]
        except (ValueError, KeyError, TypeError):
            pass
        motivo = "invalid key" if e.code in (401, 403) else str(motivo)[:200]
        raise RuntimeError(f"HTTP {e.code} from {urllib.parse.urlsplit(url).netloc}: {motivo}") from None


def scrivi(nome, contenuto):
    destinazione = os.path.join(USCITA, nome)
    provvisorio = destinazione + ".tmp"
    with open(provvisorio, "w", encoding="utf-8") as f:
        json.dump(contenuto, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(provvisorio, destinazione)
    return f"{INGRESSO}/{nome}"


def prepara_chiave():
    """La chiave nasce una volta sola. Lifestrand la legge dalla stessa cartella, che vede in sola lettura."""
    if os.path.exists(CHIAVE) and os.path.getsize(CHIAVE) >= 32:
        return
    os.makedirs(USCITA, exist_ok=True)
    provvisorio = CHIAVE + ".tmp"
    if os.path.exists(provvisorio):
        os.remove(provvisorio)
    with open(os.open(provvisorio, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as f:
        f.write(secrets.token_hex(32))
    os.replace(provvisorio, CHIAVE)


class Timelinize:
    def __init__(self):
        self.base = ENV("TIMELINIZE_URL", "http://timelinize:12002").rstrip("/") + "/api/"
        origine = ENV("TLZ_ORIGIN", "").rstrip("/")
        self.testate = {"Origin": origine, "Host": urllib.parse.urlsplit(origine).netloc} if origine else {}
        with open(CHIAVE, encoding="utf-8") as f:
            self.testate["Authorization"] = "Bearer " + f.read().strip()
        self.archivio = None

    def apri(self):
        aperti, _ = richiesta(self.base + "open-repositories", intestazioni=self.testate)
        if not aperti:
            raise RuntimeError("no timeline is open in Lifestrand")
        if len(aperti) > 1:
            raise RuntimeError("more than one timeline is open in Lifestrand")
        self.archivio = aperti[0]["instance_id"]

    def importa(self, fonte, file, opzioni=None):
        # la persona numero 1 è il proprietario dell'archivio
        risposta, _ = richiesta(self.base + "import", intestazioni=self.testate, corpo={
            "repo": self.archivio,
            "job": {
                "plan": {"files": [{
                    "data_source_name": fonte,
                    "filenames": file,
                    "data_source_options": {"owner_entity_id": 1, **(opzioni or {})},
                }]},
                "processing_options": {
                    "infer_time_zone": True,
                    "item_unique_constraints": dict.fromkeys(UNICI, True),
                },
                "estimate_total": True,
            },
        })
        return risposta["job_id"]

    def riprendi(self, lavoro):
        """Fa ripartire da dov'era un lavoro rimasto fermo, per esempio dopo un aggiornamento dello stack."""
        try:
            richiesta(self.base + "start-job", intestazioni=self.testate,
                      corpo={"repo_id": self.archivio, "job_id": lavoro})
        except RuntimeError:
            pass  # sta già per partire da solo

    def esito(self, lavoro):
        try:
            lavori, _ = richiesta(self.base + "jobs", intestazioni=self.testate, metodo="QUERY",
                                  corpo={"repo_id": self.archivio, "job_ids": [lavoro]})
        except RuntimeError as e:
            if "no rows" in str(e):  # il lavoro non esiste più: si rifà
                return "failed"
            raise
        return lavori[0]["state"] if lavori else "failed"


def conferma(tl, stato):
    """Un periodo è fatto solo se la sua importazione è riuscita. Dice se si può proseguire."""
    attesa = stato.get("attesa")
    if not attesa:
        return True
    esito = tl.esito(attesa["lavoro"])
    if esito in ("queued", "interrupted"):
        tl.riprendi(attesa["lavoro"])
    if esito in ("queued", "started", "paused", "interrupted"):
        return False
    if esito != "succeeded":
        stato.pop("impronta", None)
    elif attesa["fino_a"]:
        stato["fino_a"] = attesa["fino_a"]
        if "chat" in attesa:
            stato.setdefault("chat", {}).update(attesa["chat"])
        if "mesi" in attesa:
            stato["mesi"] = attesa["mesi"]
        if "repository" in attesa:
            stato["repository"] = attesa["repository"]
    del stato["attesa"]
    return True


ANCORA = "The previous import is still running"
NIENTE = "Nothing new"


def di_giorno():
    """I giri di giorno guardano solo da ieri in poi, e non segnano niente come fatto: a quello pensa la notte."""
    return CORRENTE["leggero"]


def ieri():
    return (dt.datetime.now().astimezone() - dt.timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)


def importa_novita(tl, stato, adesso, fonte, nome, contenuto):
    """Importa un file, ma di giorno solo se è cambiato. Restituisce il lavoro, o None."""
    impronta = hashlib.sha256(json.dumps(contenuto, sort_keys=True).encode()).hexdigest()
    if di_giorno() and stato.get("impronta") == impronta:
        return None
    lavoro = tl.importa(fonte, [scrivi(nome, contenuto)])
    stato["impronta"] = impronta
    stato["attesa"] = {"lavoro": lavoro, "fino_a": stato.get("fino_a") if di_giorno() else adesso.isoformat()}
    return lavoro


def numero(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def mese_dopo(giorno):
    return (giorno.replace(day=1) + dt.timedelta(days=32)).replace(day=1)


def dawarich(tl, stato, adesso):
    if not conferma(tl, stato):
        return ANCORA, stato["attesa"]["lavoro"]
    c = configurazione()["dawarich"]
    url, chiave = c["url"] + "/api/v1/points", c["chiave"]

    def pagina(**p):
        return richiesta(url + "?" + urllib.parse.urlencode({"order": "asc", **p}), chiave)

    def posizioni(da, a):
        punti, n = [], 1
        while True:
            blocco, testate = pagina(per_page=5000, page=n, start_at=da.isoformat(),
                                     end_at=(a - dt.timedelta(seconds=1)).isoformat())
            punti += blocco or []
            if n >= int(testate.get("X-Total-Pages") or 1):
                break
            n += 1
        caratteristiche = []
        for p in punti:
            lat, lon = numero(p.get("latitude")), numero(p.get("longitude"))
            if lat is None or lon is None:
                continue
            altro = {"altitude": numero(p.get("altitude")), "accuracy": numero(p.get("accuracy")),
                     "velocity": numero(p.get("velocity")), "battery": p.get("battery")}
            caratteristiche.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [lon, lat]},
                "properties": {"timestamp": int(p["timestamp"]),
                               **{k: v for k, v in altro.items() if v is not None}},
            })
        return {"type": "FeatureCollection", "features": caratteristiche}

    if di_giorno() and stato.get("fino_a"):
        contenuto = posizioni(ieri().astimezone(UTC), adesso + dt.timedelta(minutes=1))
        if not contenuto["features"]:
            return NIENTE, None
        lavoro = importa_novita(tl, stato, adesso, "geojson", "dawarich-oggi.geojson", contenuto)
        return (f"{len(contenuto['features'])} points checked" if lavoro else NIENTE), lavoro

    # in Dawarich possono arrivare anche posizioni vecchie, come gli allenamenti di Salute:
    # si riprendono i mesi in cui il numero dei punti è cambiato
    inizio = dt.datetime.fromisoformat(stato["fino_a"]) - SOVRAPPOSIZIONE if stato.get("fino_a") else adesso
    primo, _ = pagina(per_page=1, start_at="1990-01-01T00:00:00Z")
    if not primo:
        return "No points", None
    mese = dt.datetime.fromtimestamp(int(primo[0]["timestamp"]), UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    totale, file, mesi = 0, [], {}
    while mese <= adesso:
        fine, nome = mese_dopo(mese), f"{mese:%Y-%m}"
        ci_sono, testate = pagina(per_page=1, start_at=mese.isoformat(), end_at=(fine - dt.timedelta(seconds=1)).isoformat())
        mesi[nome] = int(testate.get("X-Total-Pages") or 1) if ci_sono else 0
        if mesi[nome] and (fine > inizio or mesi[nome] != stato.get("mesi", {}).get(nome)):
            contenuto = posizioni(mese, fine)
            if contenuto["features"]:
                file.append(scrivi(f"dawarich-{nome}.geojson", contenuto))
                totale += len(contenuto["features"])
        mese = fine
    if not file:
        return NIENTE, None
    lavoro = tl.importa("geojson", file)
    stato["attesa"] = {"lavoro": lavoro, "fino_a": adesso.isoformat(), "mesi": mesi}
    return f"{totale} points checked", lavoro


CAMPI = ("id", "date", "departure", "arrival", "note", "flightNumber", "aircraftReg", "trainNumber")
FERMATA = ("name", "iata", "lat", "lon", "tz")


def viaggi(app, percorso, elenco):
    def giro(tl, stato, adesso):
        if not conferma(tl, stato):
            return ANCORA, stato["attesa"]["lavoro"]
        c = configurazione()[app]
        risposta, _ = richiesta(c["url"] + percorso, c["chiave"])
        # si tiene solo quello che serve: niente posti, biglietti o altri passeggeri
        puliti = []
        for v in risposta[elenco]:
            p = {k: v[k] for k in CAMPI if v.get(k) is not None}
            for k in ("from", "to"):
                if v.get(k):
                    p[k] = {c: v[k][c] for c in FERMATA if v[k].get(c) is not None}
            for k in ("airline", "aircraft", "operator", "train"):
                if v.get(k):
                    p[k] = {"name": v[k].get("name") or ""}
            puliti.append(p)
        if not puliti:
            return "No trips", None
        lavoro = importa_novita(tl, stato, adesso, app, app + ".json", {elenco: puliti})
        if not lavoro:
            return NIENTE, None
        return "1 trip checked" if len(puliti) == 1 else f"{len(puliti)} trips checked", lavoro
    return giro


VISIONE = ("id", "mediaType", "mediaTitle", "showTitle", "seasonNumber", "episodeNumber", "year", "artistName",
           "albumName", "durationMs", "startedAt", "stoppedAt", "watched", "player")
TRACEARR = "/api/v1/public/"


def proprietario(utenti):
    """L'id del proprietario del server multimediale: le visioni degli altri non si importano."""
    trovati = {u["id"] for u in utenti if u.get("role") == "owner"}
    return trovati.pop() if len(trovati) == 1 else None


COPERTINE = os.path.join(USCITA, "copertine")
IMMAGINI = {"image/jpeg", "image/png", "image/webp"}


def nome_copertina(v):
    """Una copertina per film, serie o album. È lo stesso nome che calcola Timelinize (tlzapp/integrations.go)."""
    parti = {"movie": (v.get("mediaTitle"), v.get("year")), "episode": (v.get("showTitle"),),
             "track": (v.get("artistName"), v.get("albumName"))}.get(v["mediaType"], (v.get("mediaTitle"),))
    testo = "\n".join([v["mediaType"], *(str(p or "") for p in parti)])
    return hashlib.sha256(testo.encode()).hexdigest()


def scarica_copertina(base, percorso, quadrata):
    parti = urllib.parse.urlsplit(percorso)
    q = {k: v for k, v in urllib.parse.parse_qsl(parti.query) if k != "v"}
    q.update({"width": "400", "height": "400" if quadrata else "600"})
    # sempre dallo stesso server, qualunque indirizzo ci sia nella risposta
    with urllib.request.urlopen(base + parti.path + "?" + urllib.parse.urlencode(q), timeout=30) as r:
        # se l'immagine non c'è più, Tracearr risponde con un disegno SVG
        return r.read(5_000_000) if r.headers.get_content_type() in IMMAGINI else None


def scarica_copertine(base, copertine):
    """Prende le copertine che mancano. Dice se è andata bene: altrimenti si riprova al prossimo giro."""
    os.makedirs(COPERTINE, exist_ok=True)
    di_fila = 0
    for nome, (quadrata, percorsi) in copertine.items():
        destinazione = os.path.join(COPERTINE, nome)
        if os.path.exists(destinazione):
            continue
        for percorso in percorsi[:3]:  # le più recenti: quelle vecchie possono non esserci più
            try:
                dati = scarica_copertina(base, percorso, quadrata)
                di_fila = 0
            except OSError as e:
                log("tracearr: una copertina non è arrivata:", e)
                di_fila += 1
                if di_fila == 5:
                    return False
                continue
            if dati:
                with open(destinazione + ".tmp", "wb") as f:
                    f.write(dati)
                os.replace(destinazione + ".tmp", destinazione)
                break
    return True


def tracearr(tl, stato, adesso):
    if not conferma(tl, stato):
        return ANCORA, stato["attesa"]["lavoro"]
    c = configurazione()["tracearr"]
    musica = bool(c.get("musica"))
    if musica and not stato.get("musica"):
        stato.pop("fino_a", None)  # accesa adesso: serve anche quella vecchia

    def elenco(cosa, **parametri):
        pagina = 1
        while True:
            q = urllib.parse.urlencode({"page": pagina, "pageSize": 100, **parametri})
            risposta, _ = richiesta(c["url"] + TRACEARR + cosa + "?" + q, c["chiave"])
            yield from risposta["data"]
            if pagina * 100 >= risposta["meta"]["total"] or not risposta["data"]:
                return
            pagina += 1

    io = proprietario(elenco("users"))
    if not io:
        raise RuntimeError("Tracearr doesn't have a single owner")
    da = {}
    if stato.get("fino_a"):
        inizio = ieri() if di_giorno() else dt.datetime.fromisoformat(stato["fino_a"]) - SOVRAPPOSIZIONE
        da["startDate"] = inizio.date().isoformat()
    # le copertine servono anche per quello importato quando non c'erano ancora
    periodo = da if stato.get("copertine") else {}
    viste, copertine = {}, {}
    for tipo in ("movie", "episode", "live") + (("track",) if musica else ()):
        minimo = 60_000 if tipo == "track" else 300_000  # quello aperto per sbaglio non conta
        for v in elenco("history", mediaType=tipo, **periodo):
            if v["user"]["id"] != io or v.get("profile") or v["state"] != "stopped":
                continue
            if v.get("watched") or (v.get("durationMs") or 0) >= minimo:
                if v["startedAt"] >= da.get("startDate", ""):
                    viste[v["id"]] = {k: v[k] for k in VISIONE if v.get(k) is not None}
                if v.get("posterUrl"):
                    _, percorsi = copertine.setdefault(nome_copertina(v), (tipo == "track", []))
                    if v["posterUrl"] not in percorsi:
                        percorsi.append(v["posterUrl"])
    stato["copertine"] = scarica_copertine(c["url"], copertine)
    stato["musica"] = musica
    if not viste:
        if not di_giorno():
            stato["fino_a"] = adesso.isoformat()
        return NIENTE, None
    lavoro = importa_novita(tl, stato, adesso, "tracearr", "tracearr.json", {"plays": list(viste.values())})
    if not lavoro:
        return NIENTE, None
    return "1 play checked" if len(viste) == 1 else f"{len(viste)} plays checked", lavoro


def immich(tl, stato, adesso):
    if not conferma(tl, stato):
        return ANCORA, stato["attesa"]["lavoro"]
    opzioni = {"link_originals": True}
    if stato.get("fino_a"):
        da = dt.datetime.fromisoformat(stato["fino_a"]) - SOVRAPPOSIZIONE
        opzioni["uploaded_since"] = da.isoformat()
    lavoro = tl.importa("immich", [ENV("CARTELLA_IMMICH", "/imports/immich")], opzioni)
    stato["attesa"] = {"lavoro": lavoro, "fino_a": adesso.isoformat()}
    return "Import started, photos are not copied", lavoro


# poche letture e distanziate, per non insospettire WhatsApp
CHAT_PER_GIRO = 40        # già lette altre volte: servono solo i messaggi nuovi
CHAT_NUOVE_PER_GIRO = 10  # da leggere dall'inizio
FOTO_PER_GIRO = 15        # immagini di contatti e gruppi
PAUSA_FRA_CHAT = (8, 25)  # secondi
RIPOSO = dt.timedelta(hours=12)  # fra una lettura e l'altra, anche premendo «Sincronizza ora»
LETTURA = "whatsapp-lettura.json"
PERSONE_PER_GRUPPO = 60   # i gruppi più grandi si saltano
DA_SALTARE = {"call", "revoked", "order", "product", "masked", "unknown"}


def openwa(c):
    """Letture da OpenWA, al massimo una al secondo."""
    def leggi_da(percorso, metodo=None, attesa=300, **parametri):
        q = "?" + urllib.parse.urlencode(parametri) if parametri else ""
        for pausa in (1.1, 15, 30, 60):
            time.sleep(pausa)
            try:
                risposta, _ = richiesta(c["url"] + "/api/" + percorso + q, intestazioni={"X-API-Key": c["chiave"]},
                                        metodo=metodo, attesa=attesa)
                return risposta
            except RuntimeError as e:
                # 409 e 503: WhatsApp Web si sta ricaricando
                if pausa == 60 or not re.match("HTTP (409|503) ", str(e)):
                    raise
    return leggi_da


def nome_chiave(id_messaggio):
    # "true_<chat>_<chiave>[_<autore>]": la chat può cambiare forma, la chiave no
    pezzi = id_messaggio.split("_")
    return pezzi[2] if len(pezzi) > 2 else id_messaggio


def whatsapp(tl, stato, adesso):
    if not conferma(tl, stato):
        return ANCORA, stato["attesa"]["lavoro"]
    ultima = leggi(os.path.join(USCITA, LETTURA)).get("quando")
    if ultima and adesso < (libero := dt.datetime.fromisoformat(ultima) + RIPOSO):
        return f"Already read recently: available again at {libero.astimezone():%H:%M}", None
    c = configurazione()["whatsapp"]
    api = openwa(c)
    sessione = next((s for s in api("sessions") if s["status"] == "ready"), None)
    if not sessione:
        raise RuntimeError("WhatsApp is not connected: start the session in OpenWA")
    # si segna prima di cominciare: vale anche se la lettura non arriva in fondo
    scrivi(LETTURA, {"quando": adesso.isoformat()})
    base = f"sessions/{sessione['id']}/"
    lette, numeri = stato.get("chat", {}), stato.setdefault("numeri", {})

    def persona(ident, nome=None):
        if ident.endswith("@c.us"):
            telefono = ident.split("@")[0]
        else:
            if ident not in numeri:
                numeri[ident] = api(base + f"contacts/{urllib.parse.quote(ident)}/phone").get("phone")
            telefono = numeri[ident]
        return {"id": ident, "phone": telefono or "", "name": nome or ""}

    tutte = api(base + "chats")
    chat = [x for x in tutte if x.get("timestamp")
            and (x["kind"] == "individual" or (x["kind"] == "group" and c.get("gruppi")))
            and x["timestamp"] > lette.get(x["id"], 0)]
    chat.sort(key=lambda x: -x["timestamp"])
    scelte = [x for x in chat if x["id"] in lette][:CHAT_PER_GIRO]
    scelte += [x for x in chat if x["id"] not in lette][:CHAT_NUOVE_PER_GIRO]
    cartella = os.path.join(USCITA, "whatsapp")
    shutil.rmtree(cartella, ignore_errors=True)
    os.makedirs(os.path.join(cartella, "media"))
    io = sessione.get("phone")
    uscite, fatte, totale, saltate, di_fila = [], {}, 0, 0, 0
    for x in scelte:
        time.sleep(random.uniform(*PAUSA_FRA_CHAT))
        try:
            esito = una_chat(api, base, x, lette.get(x["id"], 0), persona, cartella, io)
        except (RuntimeError, OSError) as e:
            log("whatsapp: una chat non è stata letta:", re.sub(r"\d{6,}", "…", str(e)))
            saltate += 1
            di_fila += 1
            if di_fila == 3 or str(e).startswith("HTTP 429 "):
                log("whatsapp: troppi errori, ci si ferma qui")
                break
            continue
        di_fila = 0
        fatte[x["id"]] = x["timestamp"]
        if esito and esito["messages"]:
            uscite.append(esito)
            totale += len(esito["messages"])
    if chat and not fatte:
        raise RuntimeError("OpenWA didn't return any chat")
    persone = foto_profilo(api, base, tutte, {**lette, **fatte}, stato, persona, cartella)
    testo = f"{totale} messages read"
    if len(chat) > len(scelte):
        testo += f", {len(chat) - len(scelte)} more chats next time"
    if saltate:
        testo += f", {saltate} chats to retry"
    if not uscite and not persone:
        lette.update(fatte)
        stato["chat"] = lette
        return testo, None
    scrivi("whatsapp/whatsapp-sync.json", {"chats": uscite, "people": persone})
    lavoro = tl.importa("whatsapp", [INGRESSO + "/whatsapp"])
    stato["attesa"] = {"lavoro": lavoro, "fino_a": adesso.isoformat(), "chat": fatte}
    return testo, lavoro


def foto_profilo(api, base, tutte, lette, stato, persona, cartella):
    """Le immagini dei contatti e dei gruppi già letti, poche per volta e una volta sola."""
    viste = stato.setdefault("foto", [])
    da_cercare = {x["id"]: x for x in tutte if x["id"] in lette and x["id"] not in viste}
    da_cercare = dict(list(da_cercare.items())[:FOTO_PER_GIRO])
    if not da_cercare:
        return []
    persone = []
    try:
        trovate = api(base + "contacts/profile-pictures", ids=",".join(da_cercare)).get("pictures") or {}
        for ident, indirizzo in trovate.items():
            x = da_cercare.get(ident)
            if not x:
                continue
            if not indirizzo:
                viste.append(ident)  # non ce l'ha, o non la fa vedere
                continue
            parti = urllib.parse.urlsplit(indirizzo)
            if parti.scheme != "https" or not (parti.hostname or "").endswith(".whatsapp.net"):
                continue
            with urllib.request.urlopen(indirizzo, timeout=30) as r:
                dati = r.read(5_000_000) if r.headers.get_content_type() in IMMAGINI else None
            if not dati:
                continue
            if x["kind"] == "group":
                # un gruppo non è una persona: la sua immagine sta con le copertine
                os.makedirs(COPERTINE, exist_ok=True)
                file = os.path.join(COPERTINE, nome_copertina({"mediaType": "group", "mediaTitle": x.get("name")}))
            else:
                nome = f"media/profilo-{len(persone)}.jpg"
                file = os.path.join(cartella, nome)
                persone.append({**persona(ident, x.get("name")), "picture": nome})
            with open(file, "wb") as f:
                f.write(dati)
            viste.append(ident)
    except (RuntimeError, OSError) as e:
        log("whatsapp: le immagini non sono arrivate:", re.sub(r"\d{6,}", "…", str(e)))
    return persone


def una_chat(api, base, x, da, persona, cartella, io):
    gruppo = x["kind"] == "group"
    if gruppo:
        partecipanti = api(base + "groups/" + urllib.parse.quote(x["id"])).get("participants") or []
        if not 0 < len(partecipanti) <= PERSONE_PER_GRUPPO:
            return None
        membri = [persona(p["id"], p.get("name")) for p in partecipanti]
        membri = [m for m in membri if not io or m["phone"] != io]
    else:
        membri = [persona(x["id"], x.get("name"))]
        if io and membri[0]["phone"] == io:
            membri = []  # la chat con se stessi
    per_id = {m["id"]: m for m in membri}

    storia = base + f"messages/{urllib.parse.quote(x['id'])}/history"
    recenti = api(storia, limit=100, includeMedia="true")
    messaggi = {nome_chiave(m["id"]): m for m in recenti}
    if not da or (recenti and min(m["timestamp"] for m in recenti) > da):
        # servono anche quelli prima: arrivano senza foto e video
        for m in api(storia, limit=2000, deep="true"):
            messaggi.setdefault(nome_chiave(m["id"]), m)

    puliti = []
    for chiave, m in sorted(messaggi.items(), key=lambda v: v[1]["timestamp"]):
        if m["timestamp"] <= da or m.get("type") in DA_SALTARE:
            continue
        p = {"id": chiave, "timestamp": m["timestamp"], "from_me": bool(m.get("fromMe")), "text": m.get("body") or ""}
        if not p["from_me"]:
            contatto, chi = m.get("contact") or {}, (m.get("author") if gruppo else x["id"]) or m["from"]
            if chi not in per_id:
                per_id[chi] = persona(chi, contatto.get("name") or contatto.get("pushName"))
            elif not per_id[chi]["name"]:
                per_id[chi]["name"] = contatto.get("name") or contatto.get("pushName") or ""
            p["sender"] = per_id[chi]
        if m.get("isForwarded"):
            p["forwarded"] = True
        if m.get("type") == "poll" and m.get("poll"):
            p["text"] = "\n".join([m["poll"].get("name") or "", *("- " + o for o in m["poll"].get("options") or [])])
        if m.get("location"):
            luogo = m["location"]
            p["location"] = {k: luogo[k] for k in ("latitude", "longitude")}
            # il corpo di una posizione è l'anteprima della mappa, non un testo
            p["text"] = " ".join(filter(None, (luogo.get("description"), luogo.get("address"))))
        media = m.get("media") or {}
        if media.get("data"):
            tipo = (media.get("mimetype") or "application/octet-stream").split(";")[0].strip()
            est = os.path.splitext(media.get("filename") or "")[1] or mimetypes.guess_extension(tipo) or ""
            file = re.sub(r"[^A-Za-z0-9]", "", chiave)[:80] + re.sub(r"[^A-Za-z0-9.]", "", est)[:10]
            with open(os.path.join(cartella, "media", file), "wb") as f:
                f.write(base64.b64decode(media["data"]))
            p["media"] = {"file": "media/" + file, "filename": media.get("filename") or file, "type": tipo}
            if p["text"] == media.get("filename"):
                p["text"] = ""
        puliti.append(p)
    return {"id": x["id"], "name": x.get("name") or "", "group": gruppo, "members": membri, "messages": puliti}


# gli allenamenti dell'app Salute: si carica la sua esportazione, e di tutto il resto non si tiene niente
SALUTE = "apple_health"
ATTIVITA = {"TraditionalStrengthTraining": "Strength training", "FunctionalStrengthTraining": "Functional strength",
            "HighIntensityIntervalTraining": "HIIT", "MindAndBody": "Mind and body", "Other": "Workout"}
CHILOMETRI = {"km": 1, "mi": 1.609344, "m": 0.001, "yd": 0.0009144, "ft": 0.0003048}
CHILOCALORIE = {"kcal": 1, "Cal": 1, "kJ": 1 / 4.184, "cal": 0.001, "J": 1 / 4184}
MINUTI = {"min": 1, "s": 1 / 60, "sec": 1 / 60, "hr": 60, "h": 60}


def nome_attivita(tipo):
    nome = tipo.removeprefix("HKWorkoutActivityType")
    return ATTIVITA.get(nome) or re.sub(r"(?<=[a-z])(?=[A-Z])", " ", nome).capitalize() or "Workout"


# le altre misure di un allenamento: come si chiamano, in che unità si scrivono, con quanti decimali, e quanto valgono le unità di Salute
MISURE = {
    "HeartRate": ("Heart rate", "bpm", 0, {"count/min": 1, "count/s": 60}),
    "RunningPower": ("Power", "W", 0, {"W": 1}),
    "CyclingPower": ("Power", "W", 0, {"W": 1}),
    "CyclingCadence": ("Cadence", "rpm", 0, {"count/min": 1}),
    "RunningStrideLength": ("Stride length", "m", 2, {"m": 1, "cm": 0.01, "ft": 0.3048}),
    "RunningVerticalOscillation": ("Vertical oscillation", "cm", 1, {"cm": 1, "m": 100, "in": 2.54}),
    "RunningGroundContactTime": ("Ground contact time", "ms", 0, {"ms": 1, "s": 1000}),
}
CON_ESTREMI = ("Heart rate", "Power")  # delle altre basta la media
TOTALI = {"StepCount": "Steps", "SwimmingStrokeCount": "Strokes", "FlightsClimbed": "Flights climbed"}
VELOCITA = {"km/hr": 1, "km/h": 1, "mi/hr": 1.609344, "m/s": 3.6}
METRI = {"m": 1, "cm": 0.01, "km": 1000, "ft": 0.3048, "yd": 0.9144, "mi": 1609.344}
A_PIEDI = ("Running", "Walking", "Hiking")
CURVE = ("Heart rate", "Speed", "Cadence", "Elevation", "Power")
# nell'ordine di HKWeatherCondition, da 1
TEMPO = ("Clear", "Fair", "Partly cloudy", "Mostly cloudy", "Cloudy", "Fog", "Haze", "Windy", "Blustery", "Smoke", "Dust", "Snow", "Hail", "Sleet",
         "Freezing drizzle", "Freezing rain", "Rain and hail", "Rain and snow", "Rain and sleet", "Snow and sleet", "Drizzle", "Scattered showers",
         "Showers", "Thunderstorms", "Tropical storm", "Hurricane", "Tornado")


def scritto(n, unita="", decimali=0):
    return f"{n:.{decimali}f} {unita}".strip()


def al_minuto(secondi):
    return f"{int(secondi // 60)}:{int(secondi % 60):02d}"


def durata(secondi):
    secondi = round(secondi)
    return f"{secondi // 3600}:{secondi // 60 % 60:02d}:{secondi % 60:02d}" if secondi >= 3600 else al_minuto(secondi)


def dettagli(e, attivita, km, kcal, minuti, trascorsi):
    """Tutto il resto che si sa di un allenamento, già scritto come va letto."""
    d, passi = {}, None
    if minuti:
        d["Duration"] = durata(minuti * 60)
    for s in e.iter("WorkoutStatistics"):
        tipo, unita = (s.get("type") or "").removeprefix("HKQuantityTypeIdentifier"), s.get("unit")
        media, minimo, massimo, somma = (numero(s.get(k)) for k in ("average", "minimum", "maximum", "sum"))
        if tipo in MISURE and unita in MISURE[tipo][3]:
            nome, scritta, decimali, unita_note = MISURE[tipo]
            for quale, valore in (("", media), (" min", minimo), (" max", massimo)):
                if valore and (not quale or nome in CON_ESTREMI) and not (nome == "Power" and quale == " min"):
                    d[nome + quale] = scritto(valore * unita_note[unita], scritta, decimali)
        elif tipo in TOTALI and somma:
            d[TOTALI[tipo]] = scritto(somma)
            passi = somma if tipo == "StepCount" else passi
        elif tipo in ("RunningSpeed", "CyclingSpeed") and massimo and unita in VELOCITA:
            d["Speed max"] = scritto(massimo * VELOCITA[unita], "km/h", 1)
        elif tipo == "BasalEnergyBurned" and somma and unita in CHILOCALORIE and kcal:
            d["Total calories"] = scritto(somma * CHILOCALORIE[unita] + kcal)
        elif tipo == "WorkoutEffortScore" and media:
            d["Effort"] = f"{round(media)}/10"
        elif tipo == "EstimatedWorkoutEffortScore" and media:
            d.setdefault("Effort", f"{round(media)}/10")
    if passi and minuti and attivita in A_PIEDI:
        d["Cadence"] = scritto(passi / minuti, "spm")
    if km and minuti:
        if attivita in A_PIEDI:
            d["Pace"] = al_minuto(minuti * 60 / km) + " /km"
        elif attivita == "Swimming":
            d["Pace"] = al_minuto(minuti * 6 / km) + " /100 m"
        else:
            d["Speed"] = scritto(km / minuti * 60, "km/h", 1)
    for m in e.iter("MetadataEntry"):
        nome, valore = (m.get("key") or "").removeprefix("HK"), m.get("value") or ""
        n, _, unita = valore.partition(" ")
        n = numero(n)
        if n is None:
            continue
        if nome == "IndoorWorkout":
            d["Place"] = "Indoor" if n else "Outdoor"
        elif nome in ("ElevationAscended", "ElevationDescended") and unita in METRI:
            d["Elevation gain" if nome == "ElevationAscended" else "Elevation loss"] = scritto(n * METRI[unita], "m")
        elif nome == "WeatherTemperature" and unita in ("degC", "degF"):
            d["Temperature"] = scritto(n if unita == "degC" else (n - 32) / 1.8, "°C")
        elif nome == "WeatherHumidity" and unita == "%":
            d["Humidity"] = scritto(n / 100 if n > 100 else n, "%")
        elif nome == "WeatherCondition" and 1 <= n <= len(TEMPO):
            d["Conditions"] = TEMPO[int(n) - 1]
        elif nome == "AverageMETs":
            d["METs"] = scritto(n, "", 1)
        elif nome == "MaximumSpeed" and unita in VELOCITA:
            d.setdefault("Speed max", scritto(n * VELOCITA[unita], "km/h", 1))
    giri = sum(v.get("type") == "HKWorkoutEventTypeLap" for v in e.iter("WorkoutEvent"))
    if giri:
        d["Laps"] = str(giri)
    if trascorsi - minuti >= 1:
        d["Paused"] = scritto(trascorsi - minuti, "min")
    # questi due li scrive solo l'app per iPhone: valori a intervalli uguali dall'inizio alla fine, e il percorso come lo scrive Google
    for c in e.iter("WorkoutCurve"):
        valori = c.get("values") or ""
        if c.get("type") in CURVE and len(valori) < 5000 and re.fullmatch(r"[-0-9.,]*[0-9][-0-9.,]*", valori):
            d[c.get("type") + " curve"] = valori
    for p in e.iter("WorkoutRoute"):
        linea = p.get("line") or ""
        if len(linea) < 100_000 and re.fullmatch(r"[?-~]+", linea):
            d["Route"] = linea
            tempi = p.get("times") or ""  # i secondi passati da un punto all'altro
            if len(tempi) < 100_000 and re.fullmatch(r"\d+(,\d+)*", tempi):
                d["Route times"] = tempi
    return d


def allenamento(e):
    """Un elemento Workout dell'esportazione. Restituisce None se manca l'orario."""
    def misura(valore, unita, tabella):
        n = numero(valore)
        return n * tabella[unita] if n and unita in tabella else None

    try:
        inizio, fine = (dt.datetime.strptime(e.get(k) or "", "%Y-%m-%d %H:%M:%S %z") for k in ("startDate", "endDate"))
    except ValueError:
        return None
    km = misura(e.get("totalDistance"), e.get("totalDistanceUnit"), CHILOMETRI)
    kcal = misura(e.get("totalEnergyBurned"), e.get("totalEnergyBurnedUnit"), CHILOCALORIE)
    for s in e.iter("WorkoutStatistics"):  # dal 2022 i totali sono qui
        tipo = (s.get("type") or "").removeprefix("HKQuantityTypeIdentifier")
        if tipo.startswith("Distance"):
            km = km or misura(s.get("sum"), s.get("unit"), CHILOMETRI)
        elif tipo == "ActiveEnergyBurned":
            kcal = kcal or misura(s.get("sum"), s.get("unit"), CHILOCALORIE)
    minuti = misura(e.get("duration"), e.get("durationUnit"), MINUTI) or (fine - inizio).total_seconds() / 60
    attivita = nome_attivita(e.get("workoutActivityType") or "")
    a = {"activity": attivita, "start": inizio.isoformat(),
         "end": fine.isoformat(), "minutes": round(minuti), "km": round(km, 2) if km else None,
         "kcal": round(kcal) if kcal else None, "source": e.get("sourceName"),
         "details": dettagli(e, attivita, km, kcal, minuti, (fine - inizio).total_seconds() / 60) or None}
    return {k: v for k, v in a.items() if v is not None}


def leggi_allenamenti(flusso):
    # la descrizione del formato in cima al file a volte è sbagliata e bloccherebbe la lettura: si salta
    inizio, testa = b"<HealthData", b""
    while inizio not in testa:
        blocco = flusso.read(1 << 16)
        if not blocco or len(testa) > 1 << 20:
            raise RuntimeError("This is not an Apple Health export")
        testa += blocco
    lettore = xml.etree.ElementTree.XMLPullParser(("start", "end"))
    dati, radice, livello = testa[testa.index(inizio):], None, 0
    while dati:
        lettore.feed(dati)
        for evento, e in lettore.read_events():
            if evento == "start":
                radice = e if radice is None else radice
                livello += 1
                continue
            livello -= 1
            if livello == 1:
                if e.tag == "Workout" and (a := allenamento(e)):
                    yield a
                radice.clear()  # sono milioni di misure: non si tengono in memoria
        dati = flusso.read(1 << 20)
    lettore.close()


def quanto(a):
    return len(a) + len(a.get("details", {}))


def senza_doppioni(elenco):
    """Lo stesso allenamento può esserci due volte, salvato da due app: vale quello che dice di più."""
    tenuti = []
    for a in sorted(elenco, key=lambda a: dt.datetime.fromisoformat(a["start"])):
        inizio = dt.datetime.fromisoformat(a["start"])
        for i in range(len(tenuti) - 1, -1, -1):
            distanza = inizio - dt.datetime.fromisoformat(tenuti[i]["start"])
            if distanza > dt.timedelta(minutes=2):
                tenuti.append(a)
                break
            if tenuti[i]["activity"] == a["activity"]:
                if quanto(a) > quanto(tenuti[i]):
                    tenuti[i] = a
                break
        else:
            tenuti.append(a)
    return tenuti


def importa_salute(file):
    if zipfile.is_zipfile(file):
        with zipfile.ZipFile(file) as z:
            for nome in z.namelist():  # il nome dipende dalla lingua del telefono
                if nome.lower().endswith(".xml"):
                    with z.open(nome) as f:
                        if b"<!DOCTYPE HealthData" not in f.read(4096):
                            continue
                    with z.open(nome) as f:
                        trovati = list(leggi_allenamenti(f))
                    break
            else:
                raise RuntimeError("This is not an Apple Health export")
    else:
        with open(file, "rb") as f:
            trovati = list(leggi_allenamenti(f))
    trovati = senza_doppioni(trovati)
    if not trovati:
        return "No workouts in this export", None
    tl = Timelinize()
    tl.apri()
    lavoro = tl.importa(SALUTE, [scrivi(SALUTE + ".json", {"workouts": trovati})])
    # l'app per iPhone ne manda pochi alla volta, uno scritto sopra l'altro: prima questi vanno letti tutti
    fine = time.monotonic() + 100
    while time.monotonic() < fine and tl.esito(lavoro) in ("queued", "started"):
        time.sleep(1)
    return "1 workout" if len(trovati) == 1 else f"{len(trovati)} workouts", lavoro


# le chat con Claude e ChatGPT: si carica lo zip dell'esportazione, e si tiene solo il testo
def uno_alla_volta(f, pezzo=1 << 20):
    """Gli elementi di un elenco JSON, senza tenerlo tutto in memoria: il file può essere enorme."""
    leggi_uno, testo, inizio, fine = json.JSONDecoder().raw_decode, "", False, False
    while True:
        testo = testo.lstrip(" \t\r\n,") if inizio else testo.lstrip("\ufeff \t\r\n")
        if testo and not inizio:
            if testo[0] != "[":
                raise ValueError("non è un elenco")
            testo, inizio = testo[1:], True
            continue
        if inizio and testo[:1] == "]":
            return
        if testo:
            try:
                elemento, dove = leggi_uno(testo)
            except ValueError:
                if fine:
                    raise
            else:
                yield elemento
                testo = testo[dove:]
                continue
        elif fine:
            raise ValueError("il file è interrotto")
        # un elemento più lungo del previsto: si legge sempre di più, per non riprovare troppe volte
        altro = f.read(max(pezzo, len(testo)))
        fine = not altro
        testo += altro


def istante(v):
    """I secondi dal 1970, da una data scritta in uno dei modi delle due app. None se non c'è."""
    try:
        if isinstance(v, str):
            return dt.datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp()
        return v / 1000 if v > 1e11 else float(v) or None
    except (TypeError, ValueError):
        return None


def ramo(nodi, foglia, padre):
    """Le risposte rifatte restano nel file: vale solo la strada che porta all'ultimo messaggio."""
    strada, visti = [], set()
    while foglia in nodi and foglia not in visti:
        visti.add(foglia)
        strada.append(foglia)
        foglia = nodi[foglia].get(padre)
    return [nodi[n] for n in reversed(strada)]


def chat_claude(c):
    messaggi = c["chat_messages"]
    if len(messaggi) > 1 and all(m.get("parent_message_uuid") and m.get("uuid") for m in messaggi):
        ultimo = max(messaggi, key=lambda m: istante(m.get("created_at")) or 0)
        messaggi = ramo({m["uuid"]: m for m in messaggi}, ultimo["uuid"], "parent_message_uuid")
    puliti = []
    for m in messaggi:
        # il testo da solo comprende anche i ragionamenti e gli strumenti usati
        parti = [p.get("text") or "" for p in m.get("content") or [] if isinstance(p, dict) and p.get("type") == "text"]
        testo = "\n\n".join(p.strip() for p in parti if p.strip()) or ("" if m.get("content") else m.get("text") or "")
        puliti.append((m.get("uuid"), m.get("sender") == "human", istante(m.get("created_at")), testo))
    return c.get("uuid"), c.get("name"), istante(c.get("created_at")), puliti


def chat_chatgpt(c):
    nodi = c["mapping"]
    foglia = c.get("current_node")
    if foglia not in nodi:
        foglia = max(nodi, key=lambda n: istante((nodi[n].get("message") or {}).get("create_time")) or 0, default=None)
    puliti = []
    for nodo in ramo(nodi, foglia, "parent"):
        m = nodo.get("message") or {}
        contenuto, chi = m.get("content") or {}, (m.get("author") or {}).get("role")
        if (chi not in ("user", "assistant") or contenuto.get("content_type") not in ("text", "multimodal_text")
                or m.get("recipient", "all") != "all" or (m.get("metadata") or {}).get("is_visually_hidden_from_conversation")):
            continue
        parti = [p if isinstance(p, str) else p.get("text") or "" if isinstance(p, dict) and p.get("content_type") == "audio_transcription" else ""
                 for p in contenuto.get("parts") or []]
        testo = "\n\n".join(p.strip() for p in parti if p.strip())
        testo = re.sub("\ue200.*?\ue201|[\ue000-\uf8ff]", "", testo, flags=re.S)  # i rimandi alle fonti, che fuori da lì non si leggono
        puliti.append((m.get("id") or nodo.get("id"), chi == "user", istante(m.get("create_time")), testo))
    return c.get("conversation_id") or c.get("id"), c.get("title"), istante(c.get("create_time")), puliti


CHAT = {"claude": ("Claude", "chat_messages", chat_claude), "chatgpt": ("ChatGPT", "mapping", chat_chatgpt)}


def una_conversazione(leggi_chat, c):
    chiave, titolo, inizio, messaggi = leggi_chat(c)
    puliti, prima = [], inizio
    for id_messaggio, mio, quando, testo in messaggi:
        testo = testo.strip()
        quando = quando or prima
        if not testo or not id_messaggio or not quando:
            continue
        # sempre in ordine, anche quando un orario manca o è sbagliato
        quando = max(quando, prima + .001) if puliti else quando
        prima = quando
        puliti.append({"id": id_messaggio, "from_me": mio, "timestamp": round(quando * 1000), "text": testo})
    if not chiave or not puliti:
        return None
    titolo = " ".join((titolo or "").split()) or " ".join(puliti[0]["text"].split())[:80]
    return {"id": chiave, "title": titolo, "messages": puliti}


def importa_chat(app):
    nome, segno, leggi_chat = CHAT[app]
    sbagliato = RuntimeError(f"This is not a {nome} export")

    def importa(file):
        if zipfile.is_zipfile(file):
            with zipfile.ZipFile(file) as z:
                # quando sono tante, le conversazioni sono divise in più file
                nomi = sorted(n for n in z.namelist() if re.search(r"(^|/)conversations(-\d+)?\.json$", n))
                return raccogli([lambda n=n: z.open(n) for n in nomi])
        return raccogli([lambda: open(file, "rb")])

    def raccogli(da_aprire):
        quante, viste, destinazione = 0, set(), os.path.join(USCITA, app + ".json")
        try:
            with open(destinazione + ".tmp", "w", encoding="utf-8") as uscita:
                uscita.write('{"app":"%s","chats":[' % app)
                for apri in da_aprire:
                    with apri() as f:
                        try:
                            for c in uno_alla_volta(io.TextIOWrapper(f, encoding="utf-8")):
                                if not isinstance(c, dict) or not isinstance(c.get(segno), (list, dict)):
                                    raise sbagliato
                                viste.add(1)
                                chat = una_conversazione(leggi_chat, c)
                                if chat:
                                    uscita.write(("," if quante else "") + json.dumps(chat, ensure_ascii=False, separators=(",", ":")))
                                    quante += 1
                        except ValueError:
                            raise RuntimeError("The file is damaged or incomplete") if viste else sbagliato from None
                uscita.write("]}")
            if not da_aprire:
                raise sbagliato
            if not quante:
                return "No chats in this export", None
            os.replace(destinazione + ".tmp", destinazione)
        finally:
            if os.path.exists(destinazione + ".tmp"):
                os.remove(destinazione + ".tmp")
        tl = Timelinize()
        tl.apri()
        lavoro = tl.importa(app, [f"{INGRESSO}/{app}.json"])
        return "1 chat" if quante == 1 else f"{quante} chats", lavoro

    return importa


# Proxmox: cosa è cambiato nei suoi nodi, container e macchine virtuali. Si fanno solo letture (GET), e con
# una chiave a cui Proxmox stesso non permette altro.
PROXMOX_CHIAVE = re.compile(r"[^@\s!=]+@[\w.-]+![\w.-]+=[0-9a-fA-F-]{36}")
PROXMOX_UTENTE = "lifestrand@pve!app"  # quello del comando mostrato nella configurazione guidata
ASSESTAMENTO = 1800  # secondi: prima non si sa ancora se uno spegnimento era un riavvio
RIUSCITE = ("OK", "WARNINGS", "unexpected status")  # l'ultima è di quando si spegne il nodo stesso
# cosa vuol dire ogni operazione, e se è una modifica o solo qualcosa da registrare
OPERAZIONI = {
    "create": ("created", "change"), "destroy": ("deleted", "change"), "restore": ("restored from a backup", "change"),
    "clone": ("cloned", "change"), "migrate": ("moved to another node", "change"), "rollback": ("taken back to a snapshot", "change"),
    "template": ("turned into a template", "change"), "snapshot": ("snapshot taken", "log"), "delsnapshot": ("snapshot deleted", "log"),
    "start": ("started", "log"), "stop": ("stopped", "log"), "shutdown": ("stopped", "log"), "reboot": ("restarted", "log"),
    "resume": ("resumed", "log"), "suspend": ("suspended", "log"), "reset": ("restarted", "log"),
}
TRASCURABILI = {"description", "digest", "tags", "lock", "meta", "parent", "smbios1", "vmgenid", "snapshots", "pending"}
DISCO = re.compile(r"(rootfs|mp|scsi|virtio|sata|ide|efidisk|tpmstate)\d*")


class SoloQuelCertificato(http.client.HTTPSConnection):
    """Il certificato di Proxmox è fatto in casa: si ricorda quello della prima volta, e la chiave va solo a lui."""

    def __init__(self, *a, impronta, **k):
        contesto = ssl.create_default_context()
        contesto.check_hostname, contesto.verify_mode = False, ssl.CERT_NONE
        super().__init__(*a, context=contesto, **k)
        self.impronta = impronta

    def connect(self):
        super().connect()
        if hashlib.sha256(self.sock.getpeercert(True)).hexdigest() != self.impronta:
            self.close()
            raise RuntimeError("The certificate of Proxmox has changed. If it was you, open Set up again")


def impronta_certificato(url):
    parti = urllib.parse.urlsplit(url)
    contesto = ssl.create_default_context()
    contesto.check_hostname, contesto.verify_mode = False, ssl.CERT_NONE
    with socket.create_connection((parti.hostname, parti.port or 443), timeout=15) as s:
        with contesto.wrap_socket(s, server_hostname=parti.hostname) as sicura:
            return hashlib.sha256(sicura.getpeercert(True)).hexdigest()


def leggi_proxmox(c, percorso, attesa=60):
    parti = urllib.parse.urlsplit(c["url"])
    collegamento = SoloQuelCertificato(parti.hostname, parti.port or 443, timeout=attesa, impronta=c["impronta"])
    try:
        collegamento.request("GET", "/api2/json" + percorso, headers={"Authorization": "PVEAPIToken=" + c["chiave"], "Accept": "application/json"})
        risposta = collegamento.getresponse()
        corpo = risposta.read()
        if risposta.status != 200:
            raise RuntimeError("invalid key" if risposta.status in (401, 403) else f"HTTP {risposta.status} from Proxmox")
        return json.loads(corpo)["data"]
    finally:
        collegamento.close()


def configura_proxmox(url, chiave):
    """Prova indirizzo e chiave, e rifiuta le chiavi che possono modificare qualcosa."""
    chiave = chiave.removeprefix("PVEAPIToken=").strip()
    if re.fullmatch(r"[0-9a-fA-F-]{36}", chiave):
        chiave = f"{PROXMOX_UTENTE}={chiave}"
    if not PROXMOX_CHIAVE.fullmatch(chiave):
        raise ValueError("This is not a Proxmox key. Copy the long code in the line “value”")
    c = {"url": url, "chiave": chiave}
    try:
        c["impronta"] = impronta_certificato(url)
        permessi = leggi_proxmox(c, "/access/permissions", 15)
    except RuntimeError as e:
        raise ValueError("Proxmox doesn't accept this key" if "invalid key" in str(e) else str(e)) from None
    except ssl.SSLError:
        raise ValueError("Something else than Proxmox is responding at this address") from None
    except OSError:
        raise ValueError("The address is not responding") from None
    except (ValueError, KeyError, TypeError):
        raise ValueError("Something else than Proxmox is responding at this address") from None
    concessi = {p for voci in (permessi or {}).values() for p, si in voci.items() if si}
    if any(not p.endswith(".Audit") for p in concessi):
        raise ValueError("This key could also make changes. Use one that has only the PVEAuditor role")
    if not {"Sys.Audit", "VM.Audit"} <= {p for p, si in (permessi or {}).get("/", {}).items() if si}:
        raise ValueError("This key can't read anything yet: it needs the PVEAuditor role on /")
    return c


def righe_proxmox(compiti, nomi, da, fino):
    """Dal registro di Proxmox alle righe da leggere: un nodo che riparte è una cosa sola, non una per ogni container."""
    compiti = sorted((t for t in compiti if t.get("endtime") and t["starttime"] < fino), key=lambda t: t["starttime"])
    eliminati = {}
    for t in compiti:
        if t["type"] in ("vzdestroy", "qmdestroy"):
            eliminati[t["id"]] = t["starttime"]

    def nome(t):
        conosciuto = nomi.get(t["id"])
        # lo stesso numero può essere stato di un altro, prima
        if conosciuto and not (eliminati.get(t["id"], 0) >= t["starttime"] and not conosciuto.get("eliminato")):
            return conosciuto["nome"]
        return ("VM " if t["type"].startswith("q") else "CT ") + t["id"]

    righe, fatti = [], set()

    def riga(t, testo, tipo, bene=True):
        righe.append({"id": t["upid"], "time": t["starttime"], "kind": tipo, "text": testo, "node": t["node"],
                      "detail": "" if bene else str(t.get("status") or "")[:200], "failed": not bene})

    for i, t in enumerate(compiti):
        if t["upid"] in fatti:
            continue
        dopo = lambda secondi: (x for x in compiti[i + 1:] if x["starttime"] <= t["starttime"] + secondi and x["node"] == t["node"])
        tipo, bene = t["type"], str(t.get("status") or "").startswith(RIUSCITE)
        if tipo in ("startall", "stopall"):
            fine, riavvio = t["endtime"] + 10, False
            if tipo == "stopall":
                acceso = next((x for x in dopo(1800) if x["type"] == "startall"), None)
                if acceso:
                    riavvio, fine = True, acceso["endtime"] + 10
            fatti.update(x["upid"] for x in compiti if x["node"] == t["node"] and t["starttime"] - 5 <= x["starttime"] <= fine
                         and re.fullmatch("(vz|qm)(start|stop|shutdown)|startall", x["type"]))
            riga(t, f"{t['node']} " + ("restarted" if riavvio else "started" if tipo == "startall" else "stopped"), "log")
            continue
        if tipo == "vzdump":
            if not bene and not any(r["failed"] and r["node"] == t["node"] and r["text"].startswith("Backup") and t["starttime"] - r["time"] < 7200 for r in righe):
                riga(t, f"Backup of {nome(t)} failed" if t.get("id") else f"Backup failed on {t['node']}", "log", False)
            continue
        if tipo == "resize":
            riga(t, f"{nome(t)}: disk " + ("resized" if bene else "not resized"), "change" if bene else "log", bene)
            continue
        operazione = re.fullmatch("(vz|qm|qmig|ha)(\\w+)", tipo)
        operazione = {"qmigrate": "migrate", "hamigrate": "migrate"}.get(tipo) or (operazione and operazione[2])
        if operazione not in OPERAZIONI or not t.get("id"):
            continue
        testo, genere = OPERAZIONI[operazione]
        if operazione in ("stop", "shutdown", "reboot") and bene:
            # spento e riacceso subito dopo: è un riavvio
            acceso = next((x for x in dopo(300) if x["id"] == t["id"] and x["type"] in ("vzstart", "qmstart")), None)
            if acceso and str(acceso.get("status") or "").startswith(RIUSCITE):
                fatti.add(acceso["upid"])
                testo = "restarted"
        riga(t, f"{nome(t)} {testo}" if bene else f"{nome(t)}: not {testo}", genere if bene else "log", bene)
    return [r for r in righe if r["time"] >= da]


def misura(mega):
    return f"{int(mega) / 1024:g} GB" if int(mega) >= 1024 else f"{mega} MB"


def riassunto_configurazione(c):
    """Solo quello che serve per accorgersi di una modifica: niente note, indirizzi o password."""
    r = {}
    for k, v in c.items():
        v = str(v)
        if k in ("memory", "swap", "cores", "sockets", "hostname", "name", "onboot"):
            r[k] = v
        elif k not in TRASCURABILI and not k.startswith("unused"):
            grande = re.search(r"\bsize=([\w.]+)", v)
            r[k] = (grande[1] if grande and DISCO.fullmatch(k) else "") + "|" + hashlib.sha256(v.encode()).hexdigest()[:16]
    return r


def differenze(prima, ora):
    testi, altro = [], False
    for k in sorted(prima.keys() | ora.keys()):
        a, b = prima.get(k), ora.get(k)
        if a == b:
            continue
        if k in ("memory", "swap") and a and b:
            testi.append(f"{k} {misura(a)} → {misura(b)}")
        elif k in ("cores", "sockets"):
            testi.append(f"{k} {a or 'all'} → {b or 'all'}")
        elif k in ("hostname", "name"):
            testi.append(f"renamed, it was {a}")
        elif k == "onboot":
            testi.append("starts with the server" if b == "1" else "doesn't start with the server anymore")
        elif re.fullmatch(r"net\d+", k):
            testi.append("network " + ("added" if not a else "removed" if not b else "changed"))
        elif DISCO.fullmatch(k):
            pa, pb = (a or "|").split("|")[0], (b or "|").split("|")[0]
            testi.append(f"disk {pa} → {pb}" if pa and pb and pa != pb else
                         ("disk " if pa or pb else "folder ") + ("added" if not a else "removed" if not b else "changed"))
        else:
            altro = True
    if altro:
        testi.append("other settings changed")
    return testi


def proxmox(tl, stato, adesso):
    if not conferma(tl, stato):
        return ANCORA, stato["attesa"]["lavoro"]
    c, ora = configurazione()["proxmox"], int(adesso.timestamp())
    leggi_da = lambda percorso: leggi_proxmox(c, percorso)
    accesi = [n["node"] for n in leggi_da("/nodes") if n.get("status") == "online"]
    macchine = [m for m in leggi_da("/cluster/resources?type=vm") if m["node"] in accesi]

    nomi, configurazioni, versioni = (stato.setdefault(k, {}) for k in ("nomi", "configurazioni", "versioni"))
    modifiche = stato.setdefault("modifiche", [])

    def modifica(chi, testi, nodo):
        modifiche.append({"id": f"{chi}-{ora}", "time": ora, "kind": "change", "text": f"{chi}: {', '.join(testi)}", "node": nodo})

    for nodo in accesi:
        s = leggi_da(f"/nodes/{nodo}/status")
        nuova = {"Proxmox": (s.get("pveversion") or "").split("/")[1:2], "kernel": [(s.get("current-kernel") or {}).get("release")]}
        nuova = {k: v[0] for k, v in nuova.items() if v and v[0]}
        vecchia = versioni.get(nodo, {})
        testi = [f"{k} {vecchia[k]} → {v}" for k, v in nuova.items() if vecchia.get(k) not in (None, v)]
        if testi:
            modifica(nodo, testi, nodo)
        versioni[nodo] = nuova
    presenti = set()
    for m in macchine:
        chiave = str(m["vmid"])
        presenti.add(chiave)
        nomi[chiave] = {"nome": m.get("name") or chiave}
        try:
            nuova = riassunto_configurazione(leggi_da(f"/nodes/{m['node']}/{m['type']}/{chiave}/config"))
        except RuntimeError:
            continue  # la si sta spostando o eliminando proprio adesso
        vecchia = configurazioni.get(chiave)
        if vecchia is not None and (testi := differenze(vecchia, nuova)):
            modifica(nomi[chiave]["nome"], testi, m["node"])
        configurazioni[chiave] = nuova
    for chiave in set(nomi) - presenti:
        nomi[chiave]["eliminato"] = True
        configurazioni.pop(chiave, None)

    da = 0
    if stato.get("fino_a"):
        da = int((dt.datetime.fromisoformat(stato["fino_a"]) - SOVRAPPOSIZIONE).timestamp())
    compiti = []
    for nodo in accesi:
        # un'ora in più, che non si importa: serve a capire come sono cominciate le prime righe
        compiti += leggi_da(f"/nodes/{nodo}/tasks?limit=5000&since={max(da - 3600, 1)}")
    righe = righe_proxmox(compiti, nomi, da, ora - ASSESTAMENTO) + modifiche
    if not righe:
        stato["fino_a"] = adesso.isoformat()
        return NIENTE, None
    lavoro = importa_novita(tl, stato, adesso, "proxmox", "proxmox.json", {"homelab": "proxmox", "entries": righe})
    return ("Up to date", lavoro) if lavoro else (NIENTE, None)


GITHUB = ENV("GITHUB_API", "https://api.github.com")


def leggi_github(chiave, percorso, corpo=None):
    try:
        return richiesta(GITHUB + percorso, chiave, corpo, {"Accept": "application/vnd.github+json", "User-Agent": "Lifestrand"}, 60)[0]
    except RuntimeError as e:
        raise RuntimeError("GitHub doesn't accept the key: it may have expired" if "HTTP 401" in str(e) else str(e)) from None


def pagine_github(chiave, percorso):
    pagina, separa = 1, "&" if "?" in percorso else "?"
    while True:
        voci = leggi_github(chiave, f"{percorso}{separa}per_page=100&page={pagina}")
        yield from voci
        if len(voci) < 100:
            return
        pagina += 1


def configura_github(chiave):
    """Prova la chiave, e rifiuta quelle che possono modificare i repository."""
    if not chiave.startswith("github_pat_"):
        raise ValueError("This key is not of the right kind: it has to start with github_pat_")
    try:
        repository = [r for r in pagine_github(chiave, "/user/repos?affiliation=owner") if r.get("size") and not r.get("archived")]
        if not repository:
            raise ValueError("This key can't see any repository. Choose All repositories when creating it")
        repository.sort(key=lambda r: not r["private"])
        modifica = False
        try:
            # un ramo che parte da un commit inesistente: non può nascere, ma solo a chi può scrivere GitHub risponde che il
            # commit non c'è. Ogni altro rifiuto non dice niente della chiave: con una in sola lettura può arrivare anche un 422
            leggi_github(chiave, f"/repos/{repository[0]['full_name']}/git/refs", {"ref": "refs/heads/lifestrand-check", "sha": "0" * 40})
            modifica = True
        except RuntimeError as e:
            modifica = "object does not exist" in str(e).lower()
        if modifica:
            raise ValueError("This key could also make changes. Set Contents to Read-only")
        try:
            leggi_github(chiave, f"/repos/{repository[0]['full_name']}/commits?per_page=1")
        except RuntimeError:
            raise ValueError("This key can't read the commits. Add the Contents permission, Read-only") from None
    except RuntimeError as e:
        raise ValueError(str(e)) from None
    except OSError:
        raise ValueError("GitHub is not responding") from None
    return {"url": GITHUB, "chiave": chiave}


def momento(iso):
    return int(dt.datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp())


def github(tl, stato, adesso):
    """Commit, versioni e repository nuovi. Solo dei propri: di un fork, solo quello che ci si è aggiunto."""
    if not conferma(tl, stato):
        return ANCORA, stato["attesa"]["lavoro"]
    chiave = configurazione()["github"]["chiave"]
    da = dt.datetime.fromisoformat(stato["fino_a"]) - SOVRAPPOSIZIONE if stato.get("fino_a") else None
    conosciuti, righe = set(stato.get("repository", ())), []
    repository = list(pagine_github(chiave, "/user/repos?affiliation=owner"))
    # chi scrive nei propri repository, anche con un altro account: serve a riconoscersi nei fork
    io = set(stato.get("autori", ())) | {r["owner"]["login"] for r in repository}

    for r in sorted(repository, key=lambda r: r["fork"]):
        nome, nuovo = r["full_name"], r["id"] not in conosciuti or not da

        def riga(chi, quando, tipo, testo, url):
            righe.append({"id": chi, "time": quando, "kind": tipo, "text": testo, "repository": r["name"], "url": url})

        riga(f"repository-{r['id']}", momento(r["created_at"]), "repository", "Forked" if r["fork"] else "Created", r["html_url"])
        if nuovo or not di_giorno() or momento(r["pushed_at"] or r["created_at"]) >= da.timestamp():
            for v in pagine_github(chiave, f"/repos/{nome}/releases"):
                if v.get("published_at"):
                    riga(f"release-{v['id']}", momento(v["published_at"]), "release", v["tag_name"], v["html_url"])
        if not nuovo and momento(r["pushed_at"] or r["created_at"]) < da.timestamp():
            continue
        percorso = f"/repos/{nome}/commits"
        if r["fork"]:
            percorso += "?since=" + r["created_at"]
        elif not nuovo and di_giorno():
            # la notte si rilegge tutto: un commit può essere pubblicato molto dopo che è stato fatto
            percorso += "?since=" + da.strftime("%Y-%m-%dT%H:%M:%SZ")
        try:
            commit = list(pagine_github(chiave, percorso))
        except RuntimeError as e:
            if "HTTP 409" in str(e):
                continue  # è ancora vuoto
            raise
        for c in commit:
            autore, testo = c.get("author") or {}, c["commit"]["message"].strip()
            if autore.get("type") == "Bot" or not testo or (r["fork"] and autore.get("login") not in io):
                continue
            if not r["fork"] and autore.get("login"):
                io.add(autore["login"])
            quando = c["commit"]["author"]["date"]
            # non si usa il codice del commit, che cambia quando si riscrive la storia
            chi = hashlib.sha256(f"{r['id']}\n{quando}\n{testo.splitlines()[0]}".encode()).hexdigest()[:32]
            riga(chi, momento(quando), "commit", testo[:4000], c["html_url"])
    stato["autori"] = sorted(io)
    if not righe:
        stato["fino_a"] = adesso.isoformat()
        return NIENTE, None
    lavoro = importa_novita(tl, stato, adesso, "github_activity", "github.json",
                            {"github": "activity", "entries": sorted(righe, key=lambda x: (x["time"], x["id"]))})
    if not lavoro:
        return NIENTE, None
    stato["attesa"]["repository"] = sorted(r["id"] for r in repository)
    return "Up to date", lavoro


def importa_note(file):
    """I riassunti dei lavori sul server, mandati dal Mac (vedi frontend/resources/mac/lifestrand-notes.py)."""
    try:
        with open(file, encoding="utf-8") as f:
            note = [{"id": str(n["id"]), "time": int(n["time"]), "kind": "note", "text": str(n["text"])[:2000]} for n in json.load(f)["notes"]]
    except (ValueError, KeyError, TypeError):
        raise RuntimeError("These are not notes from Claude Code") from None
    if not note:
        return "Connected, no notes yet", None
    tl = Timelinize()
    tl.apri()
    lavoro = tl.importa(NOTE, [scrivi(NOTE + ".json", {"homelab": NOTE, "entries": note})])
    return "1 note" if len(note) == 1 else f"{len(note)} notes", lavoro


# le app che non si possono interrogare: si carica il file che esportano
NOTE = "claude_code"
CARICATE = {SALUTE: importa_salute, NOTE: importa_note, **{app: importa_chat(app) for app in CHAT}}


def carica_da_solo(nome, file):
    """Come giro_da_solo: chi chiama deve già avere OCCUPATO."""
    CORRENTE["fonte"] = nome
    try:
        annota(nome, True, *CARICATE[nome](file))
    except (RuntimeError, OSError) as e:
        annota(nome, False, str(e))
    except (xml.etree.ElementTree.ParseError, zipfile.BadZipFile):
        annota(nome, False, "The file is damaged or incomplete")
    except Exception:
        traceback.print_exc()
        annota(nome, False, "Unexpected error, see the log")
    finally:
        os.remove(file)
        CORRENTE["fonte"] = None
        OCCUPATO.release()


FONTI = {
    "dawarich": dawarich,
    "airtrail": viaggi("airtrail", "/api/flight/list", "flights"),
    "traintrail": viaggi("traintrail", "/api/journey/list", "journeys"),
    "tracearr": tracearr,
    "immich": immich,
    "whatsapp": whatsapp,
    "proxmox": proxmox,
    "github": github,
}
# si guardano anche di giorno, una volta all'ora: le foto arrivano dal backup notturno di Immich, WhatsApp va letto poco
DI_GIORNO = ("dawarich", "airtrail", "traintrail", "tracearr", "proxmox", "github")
ORE = range(7, 24)
# la scelta in più che hanno alcune app
SCELTA = {"whatsapp": "gruppi", "tracearr": "musica"}


def configurazione():
    c = leggi(CONFIG)
    if not c:
        # primo avvio: si parte dalle variabili dello stack, poi vale quello scritto nell'app
        for nome in PROVE:
            url, chiave = ENV(nome.upper() + "_URL", ""), ENV(nome.upper() + "_API_KEY", "")
            if url and chiave:
                c[nome] = {"url": url.rstrip("/"), "chiave": chiave, "accesa": True}
        c["immich"] = {"accesa": ENV("SINCRONIZZA_IMMICH", "no").lower() in ("si", "sì", "yes", "true", "1")}
        salva_configurazione(c)
    return c


def salva_configurazione(c):
    provvisorio = CONFIG + ".tmp"
    with open(os.open(provvisorio, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(c, f, indent=2)
    os.replace(provvisorio, CONFIG)


# per ogni app: cosa chiedere per provare la chiave, e se la risposta è quella giusta
PROVE = {
    "dawarich": ("/api/v1/points?per_page=1&page=1&start_at=2020-01-01T00:00:00Z&end_at=2020-01-02T00:00:00Z", lambda r: isinstance(r, list)),
    "airtrail": ("/api/flight/list", lambda r: isinstance(r, dict) and "flights" in r),
    "traintrail": ("/api/journey/list", lambda r: isinstance(r, dict) and "journeys" in r),
    "tracearr": (TRACEARR + "users?pageSize=100", lambda r: isinstance(r, dict) and isinstance(r.get("data"), list)),
    "whatsapp": ("/api/auth/validate", lambda r: isinstance(r, dict) and r.get("valid")),
}


def configura(nome, dati):
    """Salva indirizzo e chiave, solo dopo averli provati. Solleva ValueError con il motivo."""
    c = configurazione()
    vecchia = c.get(nome, {})
    if nome == "github" and isinstance(dati.get("homelab"), list):
        # solo quali repository mostrare anche fra le modifiche dei server: la chiave non c'entra
        c[nome] = {**vecchia, "homelab": sorted({str(r)[:100] for r in dati["homelab"][:100]})}
        return salva_configurazione(c)
    accesa = bool(dati.get("accesa"))
    if nome == "immich" or not accesa:
        c[nome] = {**vecchia, "accesa": accesa}
        return salva_configurazione(c)
    url = GITHUB if nome == "github" else str(dati.get("url") or "").strip().rstrip("/")
    chiave = str(dati.get("chiave") or "").strip()
    if url and "://" not in url:
        url = ("https://" if nome == "proxmox" else "http://") + url
    if nome == "proxmox":
        url = url.split("#")[0].rstrip("/")  # l'indirizzo copiato dal browser ha in più la pagina aperta
    try:
        parti = urllib.parse.urlsplit(url)
        valido = parti.scheme in ("http", "https") and parti.hostname and "@" not in parti.netloc and (parti.port or True)
    except ValueError:
        valido = False
    if not valido or parti.query or parti.fragment:
        raise ValueError("The address is not valid")
    if not chiave:
        # la chiave salvata non va mai mandata a un indirizzo diverso da quello per cui è stata scritta
        if not vecchia.get("chiave") or url != vecchia.get("url"):
            raise ValueError("Enter the API key")
        chiave = vecchia["chiave"]
    if not chiave.isascii() or not chiave.isprintable():
        raise ValueError("The API key contains invalid characters")
    if nome == "proxmox":
        if parti.scheme != "https":
            raise ValueError("The address of Proxmox starts with https://")
        c[nome] = {**configura_proxmox(url, chiave), "accesa": True}
        return salva_configurazione(c)
    if nome == "github":
        c[nome] = {**configura_github(chiave), "accesa": True, "homelab": vecchia.get("homelab", [])}
        return salva_configurazione(c)
    percorso, giusta = PROVE[nome]
    try:
        if nome == "whatsapp":
            risposta, _ = richiesta(url + percorso, intestazioni={"X-API-Key": chiave}, metodo="POST", attesa=15)
        else:
            risposta, _ = richiesta(url + percorso, chiave, attesa=15)
    except RuntimeError as e:
        raise ValueError("The API key is not valid" if "invalid key" in str(e) else str(e)) from None
    except ValueError:
        risposta = None
    except OSError:
        raise ValueError("The address is not responding") from None
    if not giusta(risposta):
        raise ValueError("A different app is responding at this address")
    c[nome] = {"url": url, "chiave": chiave, "accesa": True}
    if nome == "whatsapp":
        if risposta.get("role") != "viewer":
            raise ValueError("A key with the viewer role is needed, which can only read")
    if nome == "tracearr" and not proprietario(risposta["data"]):
        raise ValueError("Tracearr doesn't have a single owner")
    if nome in SCELTA:
        c[nome][SCELTA[nome]] = bool(dati.get("scelta"))
    salva_configurazione(c)


def attiva(nome):
    c = configurazione().get(nome, {})
    return bool(c.get("accesa") and (nome == "immich" or (c.get("url") and c.get("chiave"))))


def leggi(file):
    try:
        with open(file, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


def annota(nome, bene, testo, lavoro=None):
    risultati = leggi(RISULTATI)
    risultati[nome] = {"quando": dt.datetime.now(UTC).isoformat(), "bene": bene, "testo": testo, "lavoro": lavoro}
    scrivi("risultati.json", risultati)
    log(nome + ":", testo if bene else "non riuscito: " + testo)


def giro(solo=None):
    scelte = [n for n in FONTI if attiva(n) and solo in (None, n) and (n in DI_GIORNO or not di_giorno())]
    if not scelte:
        log("nessuna fonte configurata")
        return True
    os.makedirs(USCITA, exist_ok=True)
    tl = Timelinize()
    try:
        tl.apri()
    except Exception as e:
        for nome in scelte:
            annota(nome, False, f"Lifestrand is not ready: {e}")
        return False
    # lo stato vale per un archivio: con uno nuovo si riparte dall'inizio
    stato = leggi(STATO)
    if stato.get("archivio") != tl.archivio:
        stato = {"archivio": tl.archivio}
    tutto_bene = True
    for nome in scelte:
        CORRENTE["fonte"] = nome
        try:
            testo, lavoro = FONTI[nome](tl, stato.setdefault(nome, {}), dt.datetime.now(UTC))
            scrivi("stato.json", stato)
            annota(nome, True, testo, lavoro)
        except (RuntimeError, OSError) as e:
            tutto_bene = False
            annota(nome, False, str(e))
        except Exception:
            tutto_bene = False
            traceback.print_exc()
            annota(nome, False, "Unexpected error, see the log")
    return tutto_bene


OCCUPATO = threading.Lock()
SCRITTURA = threading.Lock()
CORRENTE = {"fonte": None, "leggero": False}


def giro_da_solo(solo=None, leggero=False):
    """Un giro alla volta. Chi chiama deve già avere OCCUPATO."""
    CORRENTE["leggero"] = leggero
    try:
        giro(solo)
    except Exception:
        traceback.print_exc()
    finally:
        CORRENTE.update(fonte=None, leggero=False)
        OCCUPATO.release()


class Pagina(BaseHTTPRequestHandler):
    """Quello che serve alla pagina Integrazioni di Timelinize. Le chiavi non escono mai da qui."""

    def rispondi(self, codice, corpo):
        dati = json.dumps(corpo).encode()
        self.send_response(codice)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(dati)))
        self.end_headers()
        self.wfile.write(dati)

    def copertina(self, nome):
        try:
            with open(os.path.join(COPERTINE, nome), "rb") as f:
                dati = f.read()
        except FileNotFoundError:
            return self.rispondi(404, {})
        self.send_response(200)
        self.send_header("Content-Length", str(len(dati)))
        self.end_headers()
        self.wfile.write(dati)

    def do_GET(self):
        if re.fullmatch("/copertina/[0-9a-f]{64}", self.path):
            return self.copertina(self.path.removeprefix("/copertina/"))
        if self.path != "/stato":
            return self.rispondi(404, {})
        risultati, c = leggi(RISULTATI), configurazione()
        self.rispondi(200, {
            "prossimo": prossimo_giro(ENV("SINCRONIZZA_ORA", "05:00"), dt.datetime.now())[0].astimezone(UTC).isoformat(),
            "occupato": OCCUPATO.locked(),
            "corrente": CORRENTE["fonte"],
            "fonti": [{"nome": n, "attiva": attiva(n), "ultimo": risultati.get(n), "url": c.get(n, {}).get("url"),
                       "chiave": bool(c.get(n, {}).get("chiave")), "scelta": bool(c.get(n, {}).get(SCELTA.get(n))),
                       **({"homelab": c.get(n, {}).get("homelab", [])} if n == "github" else {})}
                      for n in FONTI] + [{"nome": n, "attiva": n in risultati, "ultimo": risultati.get(n),
                                         **({"dettagli": True} if n == SALUTE else {})} for n in CARICATE],
        })

    def carica(self, fonte):
        """Riceve il file esportato da un'app, che può essere molto grande."""
        manca = int(self.headers.get("Content-Length") or 0)
        if manca <= 0:
            return self.rispondi(400, {})
        if not OCCUPATO.acquire(blocking=False):
            return self.rispondi(409, {})
        nome = None
        try:
            with tempfile.NamedTemporaryFile(dir=USCITA, prefix=".caricato-", delete=False) as f:
                nome = f.name
                while manca:
                    dati = self.rfile.read(min(manca, 1 << 20))
                    if not dati:
                        raise OSError("caricamento interrotto")
                    f.write(dati)
                    manca -= len(dati)
        except OSError as e:
            log(fonte + ":", e)
            if nome:
                os.remove(nome)
            OCCUPATO.release()
            return self.rispondi(400, {})
        threading.Thread(target=carica_da_solo, args=(fonte, nome), daemon=True).start()
        self.rispondi(202, {})

    def configura(self, nome):
        try:
            dati = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 10000)))
            with SCRITTURA:
                configura(nome, dati)
        except ValueError as e:
            return self.rispondi(400, {"errore": str(e)})
        self.rispondi(200, {})

    def do_POST(self):
        if self.path.startswith("/carica/") and self.path.removeprefix("/carica/") in CARICATE:
            return self.carica(self.path.removeprefix("/carica/"))
        if self.path.startswith("/config/") and self.path.removeprefix("/config/") in FONTI:
            return self.configura(self.path.removeprefix("/config/"))
        nome = self.path.removeprefix("/ora/") if self.path.startswith("/ora/") else None
        if self.path != "/ora" and not (nome in FONTI and attiva(nome)):
            return self.rispondi(404, {})
        if not OCCUPATO.acquire(blocking=False):
            return self.rispondi(409, {})
        threading.Thread(target=giro_da_solo, args=(nome,), daemon=True).start()
        self.rispondi(202, {})

    def log_message(self, *_):
        pass


def prossimo(ora, adesso):
    h, m = map(int, ora.split(":"))
    quando = adesso.replace(hour=h, minute=m, second=0, microsecond=0)
    return quando if quando > adesso else quando + dt.timedelta(days=1)


def prossimo_giro(ora, adesso):
    """Quando parte il prossimo giro, e se è uno di quelli leggeri."""
    tonda = adesso.replace(minute=0, second=0, microsecond=0) + dt.timedelta(hours=1)
    while tonda.hour not in ORE:
        tonda += dt.timedelta(hours=1)
    notte = prossimo(ora, adesso)
    return (notte, False) if notte <= tonda else (tonda, True)


def main():
    prepara_chiave()
    if sys.argv[1:] == ["ora"]:
        sys.exit(0 if giro() else 1)
    ora = ENV("SINCRONIZZA_ORA", "05:00")
    log("fonti attive:", ", ".join(n for n in FONTI if attiva(n)) or "nessuna")
    threading.Thread(target=ThreadingHTTPServer(("", PORTA), Pagina).serve_forever, daemon=True).start()
    for resto in os.listdir(USCITA) if os.path.isdir(USCITA) else ():
        if resto.startswith((".salute-", ".caricato-")):  # un caricamento interrotto da un riavvio
            os.remove(os.path.join(USCITA, resto))
    if dt.datetime.now().hour in ORE:
        time.sleep(60)  # Timelinize sta ancora aprendo l'archivio
        if OCCUPATO.acquire(blocking=False):
            giro_da_solo(leggero=True)
    while True:
        quando, leggero = prossimo_giro(ora, dt.datetime.now())
        if not leggero:
            log("prossimo giro completo:", quando.strftime("%Y-%m-%d %H:%M"))
        while (manca := (quando - dt.datetime.now()).total_seconds()) > 0:
            time.sleep(min(manca, 300))
        OCCUPATO.acquire()
        giro_da_solo(leggero=leggero)


if __name__ == "__main__":
    main()
