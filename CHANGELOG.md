# Changelog

Modifiche di questo fork rispetto a [timelinize/timelinize](https://github.com/timelinize/timelinize).

## 2027-01-01

### Aggiunto
- Negli spostamenti («On the move» e «Walk») si vede cosa si stava ascoltando, come negli allenamenti: le copertine tonde spuntano dall'angolo della scheda e, aprendola, c'è l'elenco. Passando su una canzone si vede sulla mappa dove si era.

### Modificato
- Quello che si ascoltava durante uno spostamento non occupa più una scheda a parte nella giornata. La musica sentita prima o dopo resta nella sua scheda.

## 2026-12-31

### Aggiunto
- «Upload files» in Import/Integrations: i file da importare si caricano dal browser, anche molto grandi e più di uno insieme. Se la connessione cade, il caricamento riprende da dove era.
- Dopo il caricamento si sceglie cosa importare, parte per parte: per Google Takeout sono Gmail, Google Photos, calendari, contatti, posizioni, attività, e di YouTube i video caricati, la cronologia e le playlist. Ciò che non si può importare è elencato a parte.
- Le mail si possono importare senza promozioni e social. Spam, cestino e bozze restano sempre fuori.
- Proton Mail: si carica lo zip della cartella creata dal suo programma di esportazione.
- I file caricati si eliminano dalla stessa pagina quando non servono più.

### Modificato
- «Files and folders» ora si chiama «Files on the server», perché mostra solo i file che sono già lì.

### Corretto
- Google Takeout in italiano: vengono riconosciuti playlist, cronologia, attività, contatti e posizioni, con le date giuste.
- Le attività di Google senza spazio tra titolo e data non restano più senza data.
- Le foto lette da uno zip non vengono più scambiate per Live Photo con un video che non esiste.
- Importando di nuovo gli stessi file, quelli senza data non si duplicano più.

## 2026-12-29

### Aggiunto
- Allenamenti con una schermata nuova: durata, distanza e calorie in grande, meteo in alto a destra, mappa del percorso e grafici a barre di battito, passo o velocità, cadenza, potenza e altitudine. Scorrendo sui grafici, un punto mostra sulla mappa dove si era in quel momento.
- In un allenamento si vede cosa si stava ascoltando in quel momento (musica, podcast) o guardando, se si era in casa. Scorrendo sui grafici si accende la canzone di quel punto, e passando su una canzone si vede dove si era.
- Dall'app per iPhone arrivano tutti i dati degli allenamenti di Apple Salute, percorso compreso; quelli già salvati si completano, senza doppioni.
- Accesso con password, che si sceglie in Settings → Password. Finché non c'è, resta tutto aperto come prima. Dopo, senza password non si vedono pagine, foto né dati; chi sbaglia più volte deve aspettare e cambiarla chiude le sessioni aperte sugli altri dispositivi.
- Con la password attiva le importazioni automatiche continuano da sole. Il programma per Mac che manda le note di Claude Code va installato di nuovo con il comando della guida, che ora contiene una chiave valida solo per quelle note.
- Password dimenticata: la variabile `TIMELINIZE_SENZA_PASSWORD` dello stack toglie il blocco per sceglierne una nuova.
- Un repository di GitHub che riguarda i propri server si può mostrare anche in Homelab: lo si sceglie nella pagina GitHub e si spunta «Show in Homelab too». In «Changes» compaiono i suoi commit.

### Modificato
- Quello che si ascoltava durante un allenamento non occupa più una scheda nella giornata: sono le copertine tonde che spuntano dall'angolo della scheda dell'allenamento.
- Nella mappa della giornata, durante un allenamento si vede il percorso registrato dall'orologio invece di quello di Dawarich.
- Se durante uno spostamento c'è un allenamento, nella giornata si nasconde solo la parte dell'allenamento: quello che viene prima e dopo resta.
- Gli sticker di WhatsApp non sono più mescolati alle foto in Photos, e nelle chat si vedono interi, senza fumetto e animati.
- Con una password, «Log Out» chiude la sessione invece dell'archivio.

### Corretto
- La mappa riempie sempre tutta la larghezza, anche se la finestra viene allargata.
- I gruppi con molte persone non compaiono più in Conversations anche come chat vuote.
- L'anteprima di una chat che finisce con una foto, un audio o una posizione lo dice, invece di «undefined».
- GitHub: le chiavi in sola lettura non vengono più rifiutate come se potessero modificare il codice.

## 2026-12-27

### Aggiunto
- Sezione «GitHub», separata da tutto il resto: commit, versioni e repository nuovi, giorno per giorno e dal primo repository in poi, con il filtro per repository. Dei fork compare solo quello che ci si è aggiunto. Si collega con una guida e una chiave in sola lettura: quelle che possono modificare il codice vengono rifiutate.
- Sezione «Homelab»: cosa è cambiato sui propri server e perché, separata dalla giornata. «Changes» ha le modifiche (memoria, dischi, rete, versioni, container creati o eliminati) e le note sui lavori fatti con Claude Code; «Log» ha accensioni, riavvii e backup falliti.
- Proxmox, in sola lettura: una chiave che potrebbe anche modificare qualcosa viene rifiutata.
- Note di Claude Code: un piccolo programma per Mac manda ogni ora solo il riassunto finale dei lavori che hanno modificato un server di casa, mai le chat o i comandi. Si possono scegliere parole da lasciare fuori.
- Configurazione guidata passo passo per Proxmox e Claude Code.
- Le chat con Claude e ChatGPT: si carica lo zip della loro esportazione in Import/Integrations e ogni chat ha la sua bolla nella giornata. Si leggono e si cercano anche in Conversations. Caricando un'esportazione più nuova entrano solo i messaggi che mancano.
- Il profilo si può modificare: nome, foto, paese dove si abita, data e luogo di nascita, con «Edit» nella pagina di ogni persona.
- Allenamenti dell'app Salute dell'iPhone (corsa, camminata, bici, pesi…) con durata, distanza e calorie: si carica la sua esportazione dalla pagina Integrazioni. Di tutti gli altri dati sanitari non si conserva niente.
- Spostamenti a piedi e con altri mezzi, ricavati dalle posizioni.
- Immagini dei contatti e dei gruppi di WhatsApp, poche per notte.
- Pagina iniziale «Today»: la giornata da sinistra a destra e, sotto, lo stesso giorno negli anni passati.
- Locandine di film e serie e copertine degli album, prese da Tracearr anche per quello già importato.
- Immich senza copiare le foto: nell'archivio restano solo collegamenti agli originali.
- Importazione dei voli di AirTrail e dei viaggi in treno di TrainTrail, con partenza e arrivo sulla mappa.
- Sincronizzazione notturna da Dawarich, AirTrail, TrainTrail e Immich (servizio `sync` nel compose).
- WhatsApp tramite OpenWA, con una chiave che può solo leggere: messaggi, foto e posizioni, un po' di chat per notte. I gruppi sono facoltativi.
- Film ed episodi visti, da Tracearr: solo quelli del proprietario del server, non degli altri utenti. La musica è facoltativa.
- Pagina Integrazioni: mostra le app collegate, com'è andata l'ultima volta e un pulsante per sincronizzare subito.
- Indirizzi e chiavi API si scrivono nella pagina Integrazioni e vengono provati prima di salvarli. Le variabili dello stack servono solo al primo avvio.

### Modificato
- Il pulsante in alto si chiama «Import/Integrations», e la voce doppia «Integrations» non è più nel menu More.
- Accanto alla foto, in alto, c'è il paese dove si abita invece del luogo di nascita.
- Pagina Map: del percorso resta solo la linea, senza un segnaposto per ogni posizione, e si vede la giornata intera anche con molti punti. La mappa di calore si accende con «Heatmap».
- L'app ora si chiama Lifestrand e ha un logo nuovo. Cartelle, variabili e container mantengono il nome di prima, così i dati restano dove sono.
- La linea del tempo è orizzontale, un giorno alla volta e a tutto schermo: in alto la mappa larga con il percorso, sotto una linea unica che scorre in orizzontale per tutta la giornata, con l'ora di ogni cosa: foto, messaggi, musica, film, viaggi, passeggiate. Passandoci sopra si vede sulla mappa dov'era; cliccando si apre lì sotto.
- I messaggi vicini nel tempo stanno in un solo riquadro con dentro le chat; quelli di WhatsApp hanno i suoi colori, anche in Conversations.
- Posizioni, viaggi, film e musica arrivano ogni ora dalle 7 alle 23, e un minuto dopo l'avvio: «Today» mostra davvero oggi. Foto e WhatsApp restano di notte.
- Menu più corto (Today, Timeline, Map, Photos, People, Conversations, More). La vecchia pagina iniziale è in More → Statistics.
- Le pagine Integrazioni e Attività e i messaggi della sincronizzazione sono in inglese, come il resto dell'app.
- Nel compose le cartelle dei dati e di Immich vanno indicate con `TIMELINIZE_DATI` e `IMMICH_UPLOAD`: non c'è più un percorso predefinito.
- WhatsApp si legge al massimo una volta ogni 12 ore, anche premendo più volte «Sincronizza ora»: poche chat per giro, con pause più lunghe, e ci si ferma subito se qualcosa non va.
- I grafici mostrano i nomi delle app (Dawarich, AirTrail, Immich…) invece dei nomi interni come «geojson».
- Il riquadro dei lavori ora si chiama Attività: dice in parole semplici cosa sta succedendo, da quale app, a che punto è e quanto manca, e permette di riprendere un'importazione che si è fermata.
- Il pulsante Import apre la pagina Integrazioni, con sotto gli altri modi di aggiungere dati, al posto del menu con le voci non ancora pronte.

### Corretto
- L'icona nella scheda del browser è quella di Lifestrand anche per chi aveva già aperto il sito con quella vecchia.
- Il logo in alto non si rimpicciolisce più fino a sparire quando la finestra è stretta: sotto i 1160 px resta il simbolo, e il nome accanto alla foto compare solo dove c'è posto.
- Le conversazioni di gruppo aperte da Conversations sono in ordine di tempo, con i messaggi più nuovi in fondo.
- Pagina Map: i segnaposto delle foto a volte sparivano appena aperta la pagina, e le posizioni ricevute in chat finivano nel proprio percorso.
- Le posizioni vecchie aggiunte in Dawarich in un secondo momento, come i percorsi degli allenamenti di Salute, non arrivavano mai: ora si riprendono i mesi in cui è cambiato qualcosa.
- Aprendo una conversazione con delle foto la pagina poteva restare in caricamento per sempre.
- Un'importazione interrotta da un aggiornamento dello stack restava ferma per sempre: ora riprende.
- Annullare un lavoro fermo bloccava il programma.
- La ricerca per significato non partiva con Python 3.13.8 e il suo lavoro restava fermo allo 0% senza dire niente.
- Richiedere un'importazione già in coda dava errore.

### Rimosso
- Le scritte «Development Preview» e «Discord» in fondo alle pagine.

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
