# Flussi d'uso

Come si usa PandaCount, passo per passo, e dove si può migliorare. Analisi del 22 dicembre 2026 sul commit
`a16d719`.

> **Stato.** M1, M2, M3, M4, M5, M6, M8 e M10 sono stati realizzati dopo l'analisi. Tabelle, diagrammi e descrizioni
> qui sotto fotografano l'app **prima** di queste modifiche; che cosa è cambiato è in [Fatto](#fatto). Restano da fare M7,
> M9, M11, M12 e M13.

**Come è stata fatta.** Ogni flusso è stato percorso nell'app vera (API in Production, PostgreSQL) con Chromium in
formato telefono, 390×844. I tocchi contati non comprendono la scrittura del testo. Non sono stati provati Safari né
un telefono vero: ciò che riguarda l'app installata su iPhone è stato riprodotto incollando il link nella pagina
iniziale, senza mai aprirlo da fuori.

Nei diagrammi il **rosso** è un vicolo cieco o una perdita di dati, il **giallo** un passaggio in più o poco chiaro. I
codici M1, M2… rimandano ai [miglioramenti](#miglioramenti).

## In breve

| Compito | Tocchi | Esito |
| --- | --- | --- |
| Entrare dal link e vedere i movimenti | 1 | bene |
| Aggiungere una spesa divisa tra tutti | 4 | bene |
| Aggiungerne subito un'altra | +2 per tornare al modulo | M5 |
| Dividere tra 2 persone su 5 | +3 | accettabile |
| Correggere una spesa dall'elenco | 3 | bene |
| Eliminare una spesa dal dettaglio | 2, con «Annulla» per circa 7 secondi | bene |
| Segnare come pagato un rimborso suggerito | 3 dall'elenco | bene |
| Annullare un «pagato» segnato per errore | 4 | M4 |
| Registrare un rimborso parziale partendo da Saldi | 7 | M4 |
| Proteggere il proprio nome | 3 | bene |
| Creare un gruppo ed entrarci | 4, login compreso | bene, poi M8 |
| Aggiungere un secondo gruppo nell'app installata su iPhone | **impossibile** | M1 |
| Riprendere un gruppo con il link rigenerato, stesso caso | **solo rimuovendolo** | M1 |

## 1. Primo ingresso

```mermaid
flowchart TD
  A([Ricevo il link del gruppo]) --> B{Dove si apre?}
  B -->|Browser| C[Verifica del link]
  B -->|App installata su iPhone| D[Copio il link]
  D --> E{Ho già un gruppo nell'app?}
  E -->|No| F[Pagina iniziale: incolla il link] --> C
  E -->|Sì| G[La pagina iniziale porta sempre ai movimenti:<br/>nessun posto dove incollare · M1]:::rosso
  C -->|Valido| H[Chi sei?]
  C -->|Personale e valido| M
  C -->|Rifiutato| I[Link non valido o revocato] --> J([Chiedo il link nuovo])
  C -->|Rete assente| K[Errore con Riprova] --> C
  H -->|Scelgo il nome| M([Movimenti])
  H -->|Aggiungo il mio nome| M
  H -->|Sto solo guardando| M
  H -->|Nome protetto| L[Avviso: serve il link personale] --> H
  classDef rosso fill:#f8d7da,stroke:#b02a37,color:#3b0a10
  classDef giallo fill:#fff3cd,stroke:#997404,color:#332701
```

- Dal browser basta un tocco. Un nome uguale a uno esistente («anna» e «Anna») viene fermato con un messaggio chiaro.
- «Per aggiungere un gruppo apri il suo link su questo dispositivo» è l'unica indicazione nel menu dei gruppi e nella
  pagina Gruppo, ma nell'app installata su iPhone il link si apre nel browser e l'app non lo riceve.

## 2. Aggiungere una spesa

```mermaid
flowchart TD
  A([Movimenti]) -->|Nuovo| B[Modulo: 8 campi, 1,6 schermate · M7]:::giallo
  B -->|Annulla con testo scritto| C{Uscire senza salvare?}
  C -->|Continua a scrivere| B
  C -->|Esci| A
  B -->|Aggiungi| D{Il server risponde?}
  D -->|Sì| E[Dettaglio della spesa<br/>l'avviso copre Modifica ed Elimina · M5]:::giallo
  E -->|Movimenti| A
  D -->|No, oppure offline| F[In coda sul dispositivo] --> A
  F -->|Torna la rete| G([Inviata, senza doppioni])
  D -->|Dati rifiutati| H[Errore nel modulo, il testo resta] --> B
  D -->|Nome protetto altrove| I[Chi sei? e movimento «non inviato»]
  I --> J[Riprova: rifiutato di nuovo · M3]:::rosso
  I --> K[Correggi, poi salva] --> G
  classDef rosso fill:#f8d7da,stroke:#b02a37,color:#3b0a10
  classDef giallo fill:#fff3cd,stroke:#997404,color:#332701
```

- Offline funziona: la spesa resta sul dispositivo, è segnata «In attesa di invio» e parte da sola al ritorno della
  rete.
- Dopo il salvataggio si arriva in posti diversi: nel dettaglio con la rete, nell'elenco senza.
- Chi «sta solo guardando» può aggiungere spese. Il modulo gli propone come pagante il primo membro dell'elenco (M6).

## 3. Correggere, eliminare, annullare

```mermaid
flowchart TD
  A([Elenco]) --> B[Dettaglio]
  B -->|Modifica| C[Modulo] -->|Salva| D{Cambiato da altri nel frattempo?}
  D -->|No| B
  D -->|Sì| E[Conflitto: non mostra che cosa è cambiato · M9]:::giallo
  E -->|Ricarica| F[Perdo le mie modifiche]:::giallo --> C
  E -->|Sovrascrivi| G[La versione dell'altro resta solo nello storico] --> B
  B -->|Elimina e conferma| H[Eliminato, avviso con Annulla]
  H -->|Annulla, entro circa 7 s| B
  H -->|Più tardi| I[Ripristina, dal dettaglio] --> B
  B -->|Storico| J[Annulla una singola modifica] --> B
  classDef giallo fill:#fff3cd,stroke:#997404,color:#332701
```

- È il flusso più solido: ogni azione si può annullare e lo storico conserva tutto.
- Senza rete «Modifica» ed «Elimina» sono disattivati e una nota spiega perché.

## 4. Saldare i debiti

```mermaid
flowchart TD
  A([Movimenti]) -->|Il tuo saldo| B[Saldi]
  B --> C[Rimborsi suggeriti, sotto l'elenco dei membri · M10]:::giallo
  C -->|Paga con PayPal o copia l'IBAN| D[Pago fuori dall'app] --> C
  C -->|Segna come pagato| E{Conferma} -->|Sì| F([Saldi aggiornati])
  F -->|Era un errore| G[Movimenti, rimborso, Elimina, conferma · M4]:::giallo
  C -->|Ho pagato solo una parte| H[Nessun comando qui:<br/>Movimenti, Nuovo, Rimborso, importo, A chi · M4]:::giallo --> F
  classDef giallo fill:#fff3cd,stroke:#997404,color:#332701
```

- Con tre membri e i dati di pagamento, il pulsante «Segna come pagato» del proprio rimborso sta già sotto la barra in
  basso: bisogna scorrere.
- Nel modulo del rimborso «A» parte vuoto, anche quando si deve dare a una persona sola.

## 5. Capire cosa è cambiato

```mermaid
flowchart LR
  A([Riapro l'app]) --> B[Riquadro novità: quante, da chi,<br/>quante mi riguardano]
  B -->|Vedi| C[Attività: nuove in alto con l'etichetta Nuovo]
  B -->|Segna come viste| D([Movimenti])
  C -->|Tocco una riga| E[Dettaglio con storico]
```

Nessun problema trovato: un tocco porta alle novità, separate da ciò che era già visto. Se una spesa è stata aggiunta e
poi eliminata, le due righe contano come due novità.

## 6. Proteggere il nome e usarlo altrove

```mermaid
flowchart TD
  A([Gruppo, Sei Anna]) -->|Proteggi| B[Nome protetto su questo dispositivo]
  B -->|Usa il mio nome su un altro dispositivo| C[Link personale: una volta sola, 7 giorni]
  C --> D[Lo mando a me stesso con un'altra app · M11]:::giallo
  D --> E{Aperto sull'altro dispositivo}
  E -->|Valido| F([Entro già come Anna])
  E -->|Usato o scaduto| G[Chi sei? con spiegazione]
  G -->|Il primo dispositivo c'è ancora| B
  G -->|Dispositivo perso| H[Azzeramento da parte dell'amministrazione]
  B -->|Rimuovo il gruppo dal dispositivo| I[La chiave si perde · M1, M2]:::rosso --> H
  classDef rosso fill:#f8d7da,stroke:#b02a37,color:#3b0a10
  classDef giallo fill:#fff3cd,stroke:#997404,color:#332701
```

## 7. Amministrazione

```mermaid
flowchart TD
  A([/admin]) -->|Token| B[Elenco dei gruppi: 7 azioni per ognuno · M12]:::giallo
  B -->|Crea| C[Link mostrato una volta sola]
  C -->|Copia| D([Lo mando al gruppo])
  C -->|Apri su questo dispositivo| E[Chi sei? di un gruppo senza membri]
  E -->|Importa da Tricount: solo testo, nessun link · M8| F[Sto solo guardando, Gruppo, Importa]:::giallo
  E -->|Aggiungo il mio nome| G([Movimenti])
  F --> H[Anteprima] -->|Conferma| I([Saldi])
  H -->|Errori| J[File e riga da correggere] -->|Scelgo di nuovo il file| H
  B -->|Nuovo link e conferma| K[Il vecchio smette subito] --> C
  B -->|Archivia| L([Gruppo in sola lettura])
  B -->|Elimina, scrivendo il nome| M([Eliminato])
  B -->|Backup o ripristino| N([File del gruppo, o gruppo con un link nuovo])
  classDef giallo fill:#fff3cd,stroke:#997404,color:#332701
```

Il backup e il ripristino sono stati letti nel codice e nei test, non percorsi a mano.

## Macchine a stati

### Movimento in coda

```mermaid
stateDiagram-v2
  state "In attesa di invio" as attesa
  state "Non inviato" as fallito
  state "Sul server" as inviato
  [*] --> attesa: salvato senza risposta del server
  attesa --> attesa: rete assente, 401, 429, 5xx
  attesa --> inviato: accettato
  attesa --> fallito: rifiutato
  fallito --> attesa: riprova o correggi
  fallito --> [*]: scarta e conferma
  attesa --> [*]: scarta e conferma
  inviato --> [*]
```

Motivi del rifiuto e vie d'uscita offerte oggi:

| Motivo | Riprova | Correggi | Scarta | Nota |
| --- | --- | --- | --- | --- |
| Dati non validi | sì | sì | sì | |
| Valuta del gruppo cambiata | «Invia così» | sì | sì | |
| Nome protetto altrove | sì | sì | sì | «Riprova» fallisce finché il dispositivo non ha la chiave (M3) |
| Gruppo archiviato | sì | no | sì | «Riprova» serve solo dopo la riattivazione |
| Conflitto | no | no | sì | |

### Nome protetto

```mermaid
stateDiagram-v2
  state "Libero" as libero
  state "Protetto" as protetto
  [*] --> libero
  libero --> protetto: Proteggi il mio nome
  protetto --> protetto: link personale usato, dispositivo aggiunto o tolto
  protetto --> libero: tolto l'ultimo dispositivo
  protetto --> libero: azzerato dall'amministrazione
```

### Link del gruppo sul dispositivo

```mermaid
stateDiagram-v2
  state "Attivo" as attivo
  state "Sola lettura" as lettura
  state "Non valido" as nonvalido
  [*] --> attivo: link aperto o incollato
  attivo --> lettura: gruppo archiviato
  lettura --> attivo: gruppo riattivato
  attivo --> nonvalido: link revocato
  nonvalido --> attivo: link nuovo
  nonvalido --> [*]: rimosso
  attivo --> [*]: rimosso
```

Con il link nuovo dello stesso gruppo restano nome scelto, chiave del nome e movimenti in coda. Rimuovendo il gruppo si
perdono tutti e tre.

## Fatto

| Codice | Com'è adesso | Tocchi prima → dopo |
| --- | --- | --- |
| M1 | «Aggiungi un gruppo» nel menu dei gruppi e nella pagina Gruppo; campo per incollare in «Link non valido», dove nome, chiave e coda restano | impossibile → possibile |
| M2 | Rimuovendo un gruppo si dice che si perde la chiave del nome protetto, sempre con conferma | |
| M3 | «Invia come Anna» (o «Invia senza nome») al posto di «Riprova»; la nota non promette più un invio automatico | 2 → 1 |
| M4 | «Altro importo» accanto a «Segna come pagato», «Annulla» nell'avviso | parziale 7 → 3, annullare 4 → 1 |
| M5 | Aggiunta una spesa si torna all'elenco, con «Apri» nell'avviso, che non copre «Nuovo» | spesa successiva +2 → +1 |
| M6 | Chi guarda soltanto deve scegliere chi ha pagato | |
| M8 | «Importa da Tricount» è un pulsante anche in «Chi sei?» e nell'elenco vuoto; con un solo membro ci sono «Aggiungi gli altri» e «Invita con il link» | importare 3 → 1 |
| M10 | «I tuoi rimborsi» subito sotto il proprio saldo, gli altri dopo l'elenco dei membri | |

## Miglioramenti

In ordine di impatto. Lo sforzo è relativo: piccolo = pochi file, medio = più schermate.

### Da fare per primi

**M1. Incollare un link da dentro l'app** (piccolo). Oggi il campo c'è solo nella pagina iniziale, che si vede solo
senza gruppi salvati. Va aggiunto nel menu dei gruppi, nella pagina Gruppo e in «Link non valido». In quest'ultima
«Torna all'inizio» riporta alla stessa pagina e l'unica uscita è «Rimuovi». Prova fatta: nome protetto e una spesa in
coda, link rigenerato. Per incollare il link nuovo si deve rimuovere il gruppo; la spesa in coda va persa (l'app avvisa
e offre di scaricarla) e «Anna» resta bloccata finché l'amministrazione non la azzera. `DeviceGroups.save` conserva già
nome e chiave quando arriva il link nuovo dello stesso gruppo: manca solo il posto dove incollarlo.

**M2. Avvisare che si perde la chiave del nome** (piccolo). «Rimuovi» su un gruppo con il link non valido parla solo dei
movimenti non inviati e, se non ce ne sono, non chiede conferma. Nella pagina Gruppo la conferma c'è, ma non nomina
la chiave. Se il nome è protetto va detto in tutte e due.

**M3. Movimento rifiutato perché il nome è protetto** (piccolo). Sostituire «Riprova» con «Invia come Anna», che fa in
un tocco quello che oggi richiede di aprire e risalvare. Inoltre la nota «partono da soli quando c'è la rete» compare
anche quando tutti i movimenti sono stati rifiutati: in quel caso va tolta.

### Meno passaggi nei compiti frequenti

**M4. Rimborsi** (piccolo). Accanto a «Segna come pagato» un comando «Altro importo», che apre il modulo già compilato:
da 7 tocchi a circa 3. Nell'avviso «Registrato» un pulsante «Annulla», come per l'eliminazione: da 4 tocchi a 1.

**M5. Dopo aver aggiunto una spesa, tornare all'elenco** (piccolo). Come già succede offline. Un tocco in meno per ogni
spesa successiva; l'avviso può avere «Apri» per chi vuole il dettaglio.

**M6. Chi guarda soltanto non deve avere un pagante già scelto** (piccolo). Il modulo propone il primo membro
dell'elenco: basta non accorgersene per attribuire la spesa alla persona sbagliata. Meglio «Scegli…».

**M7. Modulo più corto** (medio). Valuta e categoria stanno tra l'importo e la divisione, ma si usano di rado.
Raccoglierle in «Altri dettagli», aperto se già compilato, avvicina «Diviso tra» alla prima schermata.

**M8. Primo avvio di un gruppo vuoto** (piccolo). «Importa da Tricount» è solo testo sia in «Chi sei?» sia nell'elenco
vuoto: va reso un link. Nell'elenco vuoto, se c'è un solo membro, proporre anche «Aggiungi gli altri» e «Condividi il
link».

### Chiarezza

**M9. Conflitto di modifica** (medio). Mostrare chi ha modificato e i campi diversi, «tua versione» e «versione di
adesso». Oggi si sceglie alla cieca tra perdere le proprie modifiche e coprire quelle dell'altro.

**M10. In Saldi, prima i rimborsi che mi riguardano** (piccolo), subito sotto il proprio saldo e prima dell'elenco dei
membri.

**M11. Codice QR per il link personale** (medio). Il caso tipico è telefono e computer vicini. Inquadrare evita di
mandare in chat un link che dà accesso al nome. Su iPhone il QR apre il browser, quindi per l'app installata serve
comunque M1.

**M12. Amministrazione più compatta** (medio). Con 8 gruppi la pagina è lunga quasi 5 schermate. Tenere in vista
«Nuovo link» e mettere il resto in un menu.

**M13. Un solo messaggio quando si è offline** (piccolo). Con una spesa in coda la stessa informazione compare tre volte
(striscia gialla, striscia azzurra, sezione «Da inviare») e il primo movimento inizia in fondo allo schermo.

## Ordine proposto

1. M1, M2 e M3: evitano perdite di dati e blocchi. **Fatto.**
2. M4, M5, M6, M8 e M10: poche righe ciascuno, si notano ogni giorno. **Fatto.**
3. M7, M9 e M13: toccano le schermate principali, meglio con una prova su telefono.
4. M11 e M12: utili, non urgenti.
