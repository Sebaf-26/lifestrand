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
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request

ENV = os.environ.get
USCITA = ENV("CARTELLA_USCITA", "/sync")            # dove scrive questo servizio
INGRESSO = ENV("CARTELLA_TIMELINIZE", "/imports/sincronizzati")  # la stessa, vista da Timelinize
STATO = os.path.join(USCITA, "stato.json")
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
        motivo = "chiave non valida" if e.code in (401, 403) else e.read()[:200].decode(errors="replace")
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
        return ANCORA
    url, chiave = ENV("DAWARICH_URL").rstrip("/") + "/api/v1/points", ENV("DAWARICH_API_KEY")

    def pagina(**p):
        return richiesta(url + "?" + urllib.parse.urlencode({"order": "asc", **p}), chiave)

    if stato.get("fino_a"):
        inizio = dt.datetime.fromisoformat(stato["fino_a"]) - SOVRAPPOSIZIONE
    else:
        primo, _ = pagina(per_page=1, start_at="1990-01-01T00:00:00Z")
        if not primo:
            return "nessun punto"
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
    if file:
        stato["attesa"] = {"lavoro": tl.importa("geojson", file), "fino_a": adesso.isoformat()}
    return f"{totale} punti controllati"


CAMPI = ("id", "date", "departure", "arrival", "note", "flightNumber", "aircraftReg", "trainNumber")
FERMATA = ("name", "iata", "lat", "lon", "tz")


def viaggi(app, percorso, elenco):
    def giro(tl, _stato, _adesso):
        prefisso = app.upper()
        risposta, _ = richiesta(ENV(prefisso + "_URL").rstrip("/") + percorso, ENV(prefisso + "_API_KEY"))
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
            return "nessun viaggio"
        tl.importa(app, [scrivi(app + ".json", {elenco: puliti})])
        return f"{len(puliti)} viaggi controllati"
    return giro


def immich(tl, stato, adesso):
    if not conferma(tl, stato):
        return ANCORA
    opzioni = {"link_originals": True}
    if stato.get("fino_a"):
        da = dt.datetime.fromisoformat(stato["fino_a"]) - SOVRAPPOSIZIONE
        opzioni["uploaded_since"] = da.isoformat()
    lavoro = tl.importa("immich", [ENV("CARTELLA_IMMICH", "/imports/immich")], opzioni)
    stato["attesa"] = {"lavoro": lavoro, "fino_a": adesso.isoformat()}
    return "importazione avviata, senza copiare le foto"


def fonti():
    if ENV("DAWARICH_URL") and ENV("DAWARICH_API_KEY"):
        yield "dawarich", dawarich
    if ENV("AIRTRAIL_URL") and ENV("AIRTRAIL_API_KEY"):
        yield "airtrail", viaggi("airtrail", "/api/flight/list", "flights")
    if ENV("TRAINTRAIL_URL") and ENV("TRAINTRAIL_API_KEY"):
        yield "traintrail", viaggi("traintrail", "/api/journey/list", "journeys")
    if ENV("SINCRONIZZA_IMMICH", "no").lower() in ("si", "sì", "yes", "true", "1"):
        yield "immich", immich


def giro():
    attive = list(fonti())
    if not attive:
        log("nessuna fonte configurata")
        return True
    os.makedirs(USCITA, exist_ok=True)
    try:
        with open(STATO, encoding="utf-8") as f:
            stato = json.load(f)
    except FileNotFoundError:
        stato = {}
    tl = Timelinize()
    try:
        tl.apri()
    except Exception as e:
        log("Timelinize non è pronto:", e)
        return False
    # lo stato vale per un archivio: con uno nuovo si riparte dall'inizio
    if stato.get("archivio") != tl.archivio:
        stato = {"archivio": tl.archivio}
    bene = True
    for nome, funzione in attive:
        try:
            log(nome + ":", funzione(tl, stato.setdefault(nome, {}), dt.datetime.now(UTC)))
            scrivi("stato.json", stato)
        except (RuntimeError, OSError) as e:
            bene = False
            log(nome + ": non riuscito:", e)
        except Exception:
            bene = False
            log(nome + ": errore imprevisto")
            traceback.print_exc()
    return bene


def prossimo(ora, adesso):
    h, m = map(int, ora.split(":"))
    quando = adesso.replace(hour=h, minute=m, second=0, microsecond=0)
    return quando if quando > adesso else quando + dt.timedelta(days=1)


def main():
    if sys.argv[1:] == ["ora"]:
        sys.exit(0 if giro() else 1)
    ora = ENV("SINCRONIZZA_ORA", "05:00")
    log("fonti attive:", ", ".join(n for n, _ in fonti()) or "nessuna")
    while True:
        quando = prossimo(ora, dt.datetime.now())
        log("prossimo giro:", quando.strftime("%Y-%m-%d %H:%M"))
        while (manca := (quando - dt.datetime.now()).total_seconds()) > 0:
            time.sleep(min(manca, 300))
        giro()


if __name__ == "__main__":
    main()
