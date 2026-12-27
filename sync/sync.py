"""Ogni notte scarica le novità dalle altre app di casa e le importa in Timelinize.

Usa solo la libreria standard. Le chiavi arrivano dalle variabili d'ambiente e non
vengono mai scritte nei log.

  python sync.py        resta acceso e parte ogni giorno all'ora scelta
  python sync.py ora    fa un giro subito ed esce
"""
import datetime as dt
import json
import os
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ENV = os.environ.get
USCITA = ENV("CARTELLA_USCITA", "/sync")            # dove scrive questo servizio
INGRESSO = ENV("CARTELLA_TIMELINIZE", "/imports/sincronizzati")  # la stessa, vista da Timelinize
STATO = os.path.join(USCITA, "stato.json")
CONFIG = os.path.join(ENV("CARTELLA_CONFIGURAZIONE", "/config"), "integrazioni.json")  # non visibile a Timelinize
RISULTATI = os.path.join(USCITA, "risultati.json")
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
        motivo = "chiave non valida" if e.code in (401, 403) else str(motivo)[:200]
        raise RuntimeError(f"HTTP {e.code} da {urllib.parse.urlsplit(url).netloc}: {motivo}") from None


def scrivi(nome, contenuto):
    destinazione = os.path.join(USCITA, nome)
    provvisorio = destinazione + ".tmp"
    with open(provvisorio, "w", encoding="utf-8") as f:
        json.dump(contenuto, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(provvisorio, destinazione)
    return f"{INGRESSO}/{nome}"


class Timelinize:
    def __init__(self):
        self.base = ENV("TIMELINIZE_URL", "http://timelinize:12002").rstrip("/") + "/api/"
        origine = ENV("TLZ_ORIGIN", "").rstrip("/")
        self.testate = {"Origin": origine, "Host": urllib.parse.urlsplit(origine).netloc} if origine else {}
        self.archivio = None

    def apri(self):
        aperti, _ = richiesta(self.base + "open-repositories", intestazioni=self.testate)
        if not aperti:
            raise RuntimeError("in Timelinize non c'è un archivio aperto: aprilo dalla pagina")
        if len(aperti) > 1:
            raise RuntimeError("in Timelinize ci sono più archivi aperti: lasciane aperto uno solo")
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
    if esito == "succeeded":
        stato["fino_a"] = attesa["fino_a"]
    del stato["attesa"]
    return True


ANCORA = "l'importazione precedente non è finita: si riprova al prossimo giro"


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

    if stato.get("fino_a"):
        inizio = dt.datetime.fromisoformat(stato["fino_a"]) - SOVRAPPOSIZIONE
    else:
        primo, _ = pagina(per_page=1, start_at="1990-01-01T00:00:00Z")
        if not primo:
            return "nessun punto", None
        inizio = dt.datetime.fromtimestamp(int(primo[0]["timestamp"]), UTC)

    mese, totale, file = inizio.replace(day=1, hour=0, minute=0, second=0, microsecond=0), 0, []
    while mese <= adesso:
        fine, punti, n = mese_dopo(mese), [], 1
        while True:
            blocco, testate = pagina(per_page=5000, page=n, start_at=mese.isoformat(),
                                     end_at=(fine - dt.timedelta(seconds=1)).isoformat())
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
        if caratteristiche:
            file.append(scrivi(f"dawarich-{mese:%Y-%m}.geojson",
                               {"type": "FeatureCollection", "features": caratteristiche}))
            totale += len(caratteristiche)
        mese = fine
    lavoro = None
    if file:
        lavoro = tl.importa("geojson", file)
        stato["attesa"] = {"lavoro": lavoro, "fino_a": adesso.isoformat()}
    return f"{totale} punti controllati", lavoro


CAMPI = ("id", "date", "departure", "arrival", "note", "flightNumber", "aircraftReg", "trainNumber")
FERMATA = ("name", "iata", "lat", "lon", "tz")


def viaggi(app, percorso, elenco):
    def giro(tl, _stato, _adesso):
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
            return "nessun viaggio", None
        lavoro = tl.importa(app, [scrivi(app + ".json", {elenco: puliti})])
        return "1 viaggio controllato" if len(puliti) == 1 else f"{len(puliti)} viaggi controllati", lavoro
    return giro


def immich(tl, stato, adesso):
    if not conferma(tl, stato):
        return ANCORA, stato["attesa"]["lavoro"]
    opzioni = {"link_originals": True}
    if stato.get("fino_a"):
        da = dt.datetime.fromisoformat(stato["fino_a"]) - SOVRAPPOSIZIONE
        opzioni["uploaded_since"] = da.isoformat()
    lavoro = tl.importa("immich", [ENV("CARTELLA_IMMICH", "/imports/immich")], opzioni)
    stato["attesa"] = {"lavoro": lavoro, "fino_a": adesso.isoformat()}
    return "importazione avviata, senza copiare le foto", lavoro


FONTI = {
    "dawarich": dawarich,
    "airtrail": viaggi("airtrail", "/api/flight/list", "flights"),
    "traintrail": viaggi("traintrail", "/api/journey/list", "journeys"),
    "immich": immich,
}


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
}


def configura(nome, dati):
    """Salva indirizzo e chiave, solo dopo averli provati. Solleva ValueError con il motivo."""
    c = configurazione()
    vecchia = c.get(nome, {})
    accesa = bool(dati.get("accesa"))
    if nome == "immich" or not accesa:
        c[nome] = {**vecchia, "accesa": accesa}
        return salva_configurazione(c)
    url = str(dati.get("url") or "").strip().rstrip("/")
    chiave = str(dati.get("chiave") or "").strip()
    if url and "://" not in url:
        url = "http://" + url
    try:
        parti = urllib.parse.urlsplit(url)
        valido = parti.scheme in ("http", "https") and parti.hostname and "@" not in parti.netloc and (parti.port or True)
    except ValueError:
        valido = False
    if not valido or parti.query or parti.fragment:
        raise ValueError("L'indirizzo non è valido")
    if not chiave:
        # la chiave salvata non va mai mandata a un indirizzo diverso da quello per cui è stata scritta
        if not vecchia.get("chiave") or url != vecchia.get("url"):
            raise ValueError("Scrivi la chiave API")
        chiave = vecchia["chiave"]
    if not chiave.isascii() or not chiave.isprintable():
        raise ValueError("La chiave API contiene caratteri non validi")
    percorso, giusta = PROVE[nome]
    try:
        risposta, _ = richiesta(url + percorso, chiave, attesa=15)
    except RuntimeError as e:
        raise ValueError("La chiave API non è valida" if "chiave non valida" in str(e) else str(e)) from None
    except ValueError:
        risposta = None
    except OSError:
        raise ValueError("L'indirizzo non risponde") from None
    if not giusta(risposta):
        raise ValueError("A questo indirizzo risponde un'altra app")
    c[nome] = {"url": url, "chiave": chiave, "accesa": True}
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
    scelte = [n for n in FONTI if attiva(n) and solo in (None, n)]
    if not scelte:
        log("nessuna fonte configurata")
        return True
    os.makedirs(USCITA, exist_ok=True)
    tl = Timelinize()
    try:
        tl.apri()
    except Exception as e:
        for nome in scelte:
            annota(nome, False, f"Timelinize non è pronto: {e}")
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
            annota(nome, False, "errore imprevisto, i dettagli sono nel log")
    return tutto_bene


OCCUPATO = threading.Lock()
SCRITTURA = threading.Lock()
CORRENTE = {"fonte": None}


def giro_da_solo(solo=None):
    """Un giro alla volta. Chi chiama deve già avere OCCUPATO."""
    try:
        giro(solo)
    except Exception:
        traceback.print_exc()
    finally:
        CORRENTE["fonte"] = None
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

    def do_GET(self):
        if self.path != "/stato":
            return self.rispondi(404, {})
        risultati, c = leggi(RISULTATI), configurazione()
        self.rispondi(200, {
            "prossimo": prossimo(ENV("SINCRONIZZA_ORA", "05:00"), dt.datetime.now()).astimezone(UTC).isoformat(),
            "occupato": OCCUPATO.locked(),
            "corrente": CORRENTE["fonte"],
            "fonti": [{"nome": n, "attiva": attiva(n), "ultimo": risultati.get(n), "url": c.get(n, {}).get("url"),
                       "chiave": bool(c.get(n, {}).get("chiave"))} for n in FONTI],
        })

    def configura(self, nome):
        try:
            dati = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 10000)))
            with SCRITTURA:
                configura(nome, dati)
        except ValueError as e:
            return self.rispondi(400, {"errore": str(e)})
        self.rispondi(200, {})

    def do_POST(self):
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


def main():
    if sys.argv[1:] == ["ora"]:
        sys.exit(0 if giro() else 1)
    ora = ENV("SINCRONIZZA_ORA", "05:00")
    log("fonti attive:", ", ".join(n for n in FONTI if attiva(n)) or "nessuna")
    threading.Thread(target=ThreadingHTTPServer(("", PORTA), Pagina).serve_forever, daemon=True).start()
    while True:
        quando = prossimo(ora, dt.datetime.now())
        log("prossimo giro:", quando.strftime("%Y-%m-%d %H:%M"))
        while (manca := (quando - dt.datetime.now()).total_seconds()) > 0:
            time.sleep(min(manca, 300))
        OCCUPATO.acquire()
        giro_da_solo()


if __name__ == "__main__":
    main()
