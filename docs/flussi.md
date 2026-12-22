# Flussi d'uso

Come si usa PandaCount, passo per passo: i percorsi principali, quanti tocchi costano e gli stati in cui si possono
trovare movimenti, nomi e link. Serve a chi cambia l'interfaccia, per non allungare i compiti frequenti e non
riaprire vicoli ciechi. I dettagli delle funzioni sono nel [`README.md`](../README.md); i percorsi sono coperti dai test in
`web/e2e/`.

## Tocchi per compito

Sul telefono, dall'elenco dei movimenti se non è detto altro. Toccare un campo conta, scrivere il testo no.

| Compito | Tocchi |
| --- | --- |
| Entrare dal link e vedere i movimenti | 1 |
| Aggiungere una spesa divisa tra tutti | 4; per la successiva si è già nell'elenco |
| Indicare anche la valuta (il cambio si compila da solo) o la categoria | +2 |
| Dividere tra 2 persone su 5 | +3 |
| Correggere una spesa | 3 |
| Eliminare una spesa dal dettaglio | 2, con «Annulla» per circa 7 secondi |
| Segnare come pagato un rimborso suggerito | 3, e 1 per annullare |
| Registrare un rimborso parziale, da Saldi | 3 |
| Aggiungere un altro gruppo incollando il link | 4 |
| Riprendere un gruppo con il link rigenerato, da «Link non valido» | 2 |
| Proteggere il proprio nome | 3 |
| Creare un gruppo ed entrarci, login compreso | 4 |

## 1. Primo ingresso

```mermaid
flowchart TD
  A([Ricevo il link del gruppo]) --> B{Dove si apre?}
  B -->|Browser| C[Verifica del link]
  B -->|App installata su iPhone| D[Copio il link]
  D --> E{Ho già un gruppo nell'app?}
  E -->|No| F[Pagina iniziale: incollo il link] --> C
  E -->|Sì| G[Menu dei gruppi, Aggiungi un gruppo:<br/>incollo il link] --> C
  C -->|Valido| H[Chi sei?]
  C -->|Personale e valido| M
  C -->|Rifiutato| I[Link non valido o revocato] --> J([Chiedo il link nuovo])
  C -->|Rete assente| K[Errore con Riprova] --> C
  H -->|Scelgo il nome| M([Movimenti])
  H -->|Aggiungo il mio nome| M
  H -->|Sto solo guardando| M
  H -->|Nome protetto| L[Avviso: serve il link personale] --> H
  H -->|Gruppo vuoto| N[Importa da Tricount:<br/>i nomi arrivano dal file] --> H
```

## 2. Aggiungere una spesa

```mermaid
flowchart TD
  A([Movimenti]) -->|Nuovo| B[Modulo: descrizione, importo, data, pagante, divisione]
  B -->|Valuta estera| W[Cambio del giorno già compilato,<br/>o l'ultimo usato se manca] --> B
  B -->|Altri dettagli| V[Categoria] --> B
  B -->|Annulla con testo scritto| C{Uscire senza salvare?}
  C -->|Continua a scrivere| B
  C -->|Esci| A
  B -->|Aggiungi| D{Il server risponde?}
  D -->|Sì| E[Avviso con Apri] --> A
  D -->|No, oppure offline| F[In coda sul dispositivo] --> A
  F -->|Torna la rete| G([Inviata, senza doppioni])
  D -->|Dati rifiutati| H[Errore nel modulo, il testo resta] --> B
  D -->|Nome protetto altrove| I[Chi sei? e movimento «non inviato»]
  I -->|Invia come il nome di adesso| G
  I -->|Correggi| K[Modulo] --> G
```

- La valuta sta accanto all'importo, con quelle già usate nel gruppo in cima all'elenco. Il cambio proposto segue la data;
  quello scritto a mano o salvato con il movimento no. Cambiando valuta si riparte dal cambio di quella nuova (o da
  quello salvato, se si torna alla valuta del movimento). Se non arriva, salvare si può lo stesso scrivendolo.
- «Altri dettagli» si apre da solo se la categoria è già compilata.
- Chi guarda soltanto deve scegliere chi ha pagato: nessun nome è proposto.
- Senza rete c'è un avviso solo, «Sei offline». Quanti movimenti aspettano lo dice la sezione «Da inviare» in
  Movimenti e l'avviso nelle altre pagine.

## 3. Correggere, eliminare, annullare

```mermaid
flowchart TD
  A([Elenco]) --> B[Dettaglio]
  B -->|Modifica| C[Modulo] -->|Salva| D{Cambiato da altri nel frattempo?}
  D -->|No| B
  D -->|Sì| E[Confronto: chi l'ha cambiato,<br/>la mia versione e quella di adesso]
  E -->|Ricarica| C
  E -->|Sovrascrivi| F{Cambiato ancora?}
  F -->|No| B
  F -->|Sì| E
  B -->|Elimina e conferma| H[Eliminato, avviso con Annulla]
  H -->|Annulla, entro circa 7 s| B
  H -->|Più tardi| I[Ripristina, dal dettaglio] --> B
  B -->|Storico| J[Annulla una singola modifica] --> B
```

- Ogni azione si può annullare: la versione sovrascritta resta nello storico.
- Se nel frattempo il movimento è stato eliminato, il confronto lo dice e non propone di sovrascrivere.
- Senza rete «Modifica» ed «Elimina» sono disattivati e una nota spiega perché.

## 4. Saldare i debiti

```mermaid
flowchart TD
  A([Movimenti]) -->|Il tuo saldo| B[Saldi: I tuoi rimborsi]
  B -->|Paga con PayPal o copia l'IBAN| C[Pago fuori dall'app] --> B
  B -->|Segna come pagato| D{Conferma} -->|Sì| E([Saldi aggiornati])
  E -->|Annulla, dall'avviso| B
  B -->|Altro importo| F[Modulo già compilato:<br/>manca solo l'importo] --> E
```

I rimborsi degli altri vengono dopo l'elenco dei membri.

## 5. Capire cosa è cambiato

```mermaid
flowchart LR
  A([Riapro l'app]) --> B[Riquadro novità: quante, da chi,<br/>quante mi riguardano]
  B -->|Vedi| C[Attività: nuove in alto con l'etichetta Nuovo]
  B -->|Segna come viste| D([Movimenti])
  C -->|Tocco una riga| E[Dettaglio con storico]
```

## 6. Proteggere il nome e usarlo altrove

```mermaid
flowchart TD
  A([Chi sei? o Membri]) -->|Proteggi| B[Nome protetto su questo dispositivo]
  B -->|Usa il mio nome su un altro dispositivo| C[Link personale e codice QR:<br/>una volta sola, 7 giorni]
  C -->|Inquadro il codice, o mi mando il link| E{Aperto sull'altro dispositivo}
  E -->|Valido| F([Entro già con il mio nome])
  E -->|Usato o scaduto| G[Chi sei? con spiegazione]
  G -->|Il primo dispositivo c'è ancora| B
  G -->|Dispositivo perso| H[Azzeramento da parte dell'amministrazione]
  B -->|Rimuovo il gruppo dal dispositivo| I{Conferma: la chiave si perde}
  I -->|Annulla| B
  I -->|Rimuovi| H
```

## 7. Amministrazione

```mermaid
flowchart TD
  A(["/admin"]) -->|Token| B[Elenco dei gruppi]
  B -->|Crea| C[Link mostrato una volta sola]
  B -->|Nuovo link e conferma| K[Il vecchio smette subito] --> C
  C -->|Copia| D([Lo mando al gruppo])
  C -->|Apri su questo dispositivo| E[Chi sei? di un gruppo senza membri]
  E -->|Importa da Tricount| H[Anteprima] -->|Conferma| I([Saldi])
  H -->|Errori| J[File e riga da correggere] -->|Scelgo di nuovo il file| H
  E -->|Aggiungo il mio nome| G([Movimenti vuoti: Aggiungi gli altri,<br/>Invita con il link, Importa])
  B -->|Altre azioni| L[Rinomina, valuta, archivia, nomi protetti,<br/>storico, elimina scrivendo il nome]
  B -->|Backup o ripristino| N([File del gruppo, o gruppo con un link nuovo])
```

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

Vie d'uscita da «Non inviato», oltre a «Scarta» che c'è sempre:

| Motivo del rifiuto | Invio | Correggi |
| --- | --- | --- |
| Dati non validi | «Riprova» | sì |
| Valuta del gruppo cambiata | «Invia così» | sì |
| Nome protetto altrove | «Invia come» il nome di adesso, o «Invia senza nome» | sì |
| Gruppo archiviato | «Riprova», utile dopo la riattivazione | no |
| Già arrivato e poi modificato da altri | no | no |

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
  nonvalido --> attivo: incollato il link nuovo
  nonvalido --> [*]: rimosso
  attivo --> [*]: rimosso
```

Con il link nuovo dello stesso gruppo restano nome scelto, chiave del nome e movimenti in coda. Rimuovendo il gruppo si
perdono tutti e tre, e la conferma lo dice.

## Limiti noti

- Su iPhone un link, anche aperto dal codice QR, va sempre nel browser: nell'app installata va incollato.
- Tocchi e percorsi sono verificati con Chromium in formato telefono (390×844), non con Safari né su un telefono vero.
