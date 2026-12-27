# Changelog

Modifiche di questo fork rispetto a [timelinize/timelinize](https://github.com/timelinize/timelinize).

## 2026-12-27

### Aggiunto
- Immich senza copiare le foto: nell'archivio restano solo collegamenti agli originali.
- Importazione dei voli di AirTrail e dei viaggi in treno di TrainTrail, con partenza e arrivo sulla mappa.
- Sincronizzazione notturna da Dawarich, AirTrail, TrainTrail e Immich (servizio `sync` nel compose, spento finché non si scrivono le chiavi).

## 2026-12-26

### Aggiunto
- Importazione da un backup di Immich: foto, album, persone e luoghi (da ephun).
- Importazione da Discord, YouTube, Yamtrack e Koito (da ephun), Spotify (da MinerMunch), Element/Matrix (da rndmh3ro).
- Esportazioni GeoJSON con estensione `.json`, come quelle di Dawarich (da ephun).
- WhatsApp: date con l'anno a due cifre ed esportazioni dei telefoni americani (da cu-idlab).
- Facebook, Instagram, Google Foto e iCloud: formati vecchi e nuovi, anche in HTML per Facebook e Instagram (da cu-idlab).
- Guida per scaricare i propri archivi dai vari servizi e pacchetto con tutta la linea del tempo (da cu-idlab).
- Immich come archivio delle foto, spento di fabbrica, e grafo delle relazioni di un elemento (da nikbpetrov).
- A fine importazione il riepilogo dice quanti elementi sono nuovi, aggiornati o saltati (da nikbpetrov).
- `docker-compose.yml` per Portainer.

### Modificato
- Ricerca più veloce (da stevenhorner).
- Reimportando, i campi rimasti vuoti si completano anche se l'elemento arriva da un'importazione precedente (da samuelmoede).
- L'immagine Docker usa una versione fissa di libvips e conosce i fusi orari.

### Corretto
- Portainer cercava l'immagine su Docker Hub invece di costruirla.
- I file JSON di Dawarich oltre i 4 KB non venivano riconosciuti.
- Reimportare foto con persone riconosciute dava errore e non aggiornava il collegamento.
- Precedente e successiva nella galleria con foto di fusi orari diversi (da ralfebert).

### Rimosso
- Pubblicazione automatica delle immagini Docker.
