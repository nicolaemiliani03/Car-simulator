# Asfalto — Driving Simulator

Simulatore di guida realistico nel browser (Three.js), con vista dall'abitacolo e scelta del circuito.

## Avvio

```bash
npm install
npm run dev
```

Apri http://localhost:5173, scegli circuito, vettura e impostazioni, poi **IN PISTA**.

## Caratteristiche

- **Fisica a 1000 Hz**: modello a 4 ruote con pneumatici Pacejka a slittamento combinato (ellisse d'aderenza), sensibilità al carico, trasferimenti di carico longitudinali/laterali, rotazione delle ruote, curva di coppia del motore, limitatore, freno motore, cambio sequenziale con tempi di cambiata, frizione automatica in partenza, differenziale autobloccante (RWD/FWD/AWD), freni con ripartizione, ABS e controllo trazione, aerodinamica (resistenza e deportanza), pendenze e curve sopraelevate, collisioni con le barriere.
- **4 circuiti originali**: Autodromo Valle Verde (giorno), Circuito del Lago (pomeriggio), Costa del Tramonto (tramonto), Anello Alta Velocità (ovale sopraelevato).
- **3 vetture**: GT sportiva RWD, hypercar V12 con deportanza, hot hatch AWD.
- **Abitacolo**: volante che ruota con il rapporto sterzo reale, mani e braccia, cruscotto digitale con luci di cambiata, specchietti retrovisori funzionanti, movimento della testa con le forze G, vibrazioni su cordoli ed erba.
- **Audio procedurale**: motore in base a giri e carico, stridio gomme, vento, cordoli, urti.
- Cronometraggio dei giri, giro migliore, delta in tempo reale, giri non validi se si esce di pista, minimappa.

## Comandi

| Azione | Tastiera | Gamepad / volante |
|---|---|---|
| Acceleratore / freno | W / S (frecce) | grilletti |
| Sterzo | A / D (frecce) | stick / volante |
| Marcia su / giù | E / Q | dorsali |
| Freno a mano | Spazio | A |
| Guarda sx / dx / dietro | Z / X / B | stick destro |
| Rientra in pista | R | Y |
| Cambio auto/man, TCS, ABS | G, T, Y | |
| HUD, muto, pausa | H, M, Esc | Start |

Con il cambio automatico, tieni premuto il freno da fermo per inserire la retromarcia.

## Arduino Nano + IMU come volante

Il simulatore legge un Arduino Nano con MPU6050 (GY-521) via **Web Serial** (Chrome o Edge), usando il firmware del Playbook del workshop (`firmware/playbook/playbook.ino`, 115200 baud, righe `roll:…,pitch:…,yaw:…`).

Collegamenti MPU6050: VCC → 5V, GND → GND, SCL → A5, SDA → A4. Encoder EC11 facoltativo: A → D5, B → D6, C → GND, pulsante → A0 e GND.

1. Carica il firmware sul Nano e lascia la scheda ferma per 1 secondo all'accensione (calibrazione del giroscopio).
2. Chiudi il Monitor seriale di Arduino IDE.
3. Nel menu, sezione **04 Arduino · IMU**, premi **Connetti scheda** e scegli la porta.
4. Tieni la breadboard dritta e premi **Calibra centro**; ruotala come un volante e verifica la barra dello sterzo (usa *Asse sterzo* e *Inverti sterzo* se gira al contrario).
5. Facoltativo: *Gas / freno → Inclinazione IMU* per accelerare inclinando in avanti e frenare inclinando indietro.

In gara **C** (o *Calibra IMU* nel menu di pausa) ricentra lo sterzo. La tastiera resta attiva e ha la precedenza quando premuta. Con l'encoder, ogni scatto cambia marcia e il pulsante è il freno a mano.

## Struttura

- `src/physics/` — modello pneumatico e veicolo
- `src/world/` — circuito (campionamento, superfici), scenario, texture procedurali
- `src/cockpit/` — abitacolo e strumentazione
- `src/data/` — definizioni di vetture e circuiti
- `src/arduino.js`, `src/ui/arduinoPanel.js` — lettura seriale dell'IMU e pannello di configurazione
- `src/game.js`, `src/main.js`, `src/ui/` — ciclo di gioco, menu, HUD
