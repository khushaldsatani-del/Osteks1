// German - the original wording of the sheets and the offer letters.
const de = {
  app: {
    title: "Angebot erstellen",
    subtitle: "KTL- und Pulverangebote mit Excel-Kalkulation",
    docTitle: "Angebot erstellen · Vorschau",
  },
  shell: {"openMenu": "Menü öffnen", "closeMenu": "Menü schließen", "menu": "Hauptmenü", "workPlace": "Arbeitsplatz", "allDocuments": "Alle Dokumente", "testReport": "Prüfbericht", "eightD": "8D-Report", "shiftPlanning": "Schichtplanung", "productionView": "Produktionsübersicht", "normLibrary": "Normbibliothek"},
  form: {"moreValues": "Weitere Werte", "changed": "{n} geändert", "useFromWeight": "Aus Gewicht übernehmen: {value}", "useFromWeightPulver": "Aus Gewicht übernehmen: {cm2} cm² ({mm2} mm²)", "notInPrice": "zur Info – nicht im Preis"},
  price: {"calculated": "Kalkulierter Preis / Stk.", "excel": {"base": "Preis pro Teil", "pickling": "Beizen (25ct/m²)", "masking": "Maskierung pro Teil [0,10ct/Teil]", "casting": "Gußzuschlag", "sum": "Summe", "etz": "zzgl. ETZ (Januar 2024)", "total": "Summe/Teil nach alter Kalkulation", "offerPrice": "Angebotspreis"}, "details": "Kalkulation im Detail", "pulverExcel": {"withoutMaterial": "Preis ohne Material", "material": "Materialeinsatz", "withMaterial": "Preis mit Material", "etz": "zzgl. ETZ", "price": "kalk. Preis incl. ETZ", "offerPrice": "Angebotspreis pro Stück"}, "missing": "Noch eingeben: {fields}", "invalid": "Bitte prüfen (darf nicht negativ oder 0 sein): {fields}", "warnings": "Ohne Pulverkosten – fehlt: {fields}"},
  materials: { steel: "Stahl", stainless: "Edelstahl", aluminium: "Aluminium", castIron: "Guss", zinc: "Zinkdruckguss" },
  units: { pcs: "Stk." },
  common: { yes: "Ja", no: "Nein", close: "Schließen", done: "Fertig", language: "Sprache" },
  process: { label: "Verfahren", ktl: "KTL", pulver: "Pulver", schaeumen: "Schäumen" },
  top: {
    chooseCustomer: "Kunde wählen",
    offerNo: "Angebot {no}",
    noOfferNo: "ohne Angebotsnummer",
    new: "Neu",
    newTitle: "Neues leeres Angebot",
    settings: "Kalkulationsvorgaben",
    preview: "Angebot ansehen",
    save_idle: "Speichern",
    save_saving: "Speichert …",
    save_saved: "Gespeichert",
    save_error: "Nicht gespeichert",
    saveError: "Die Datenbank war nicht erreichbar – bitte erneut speichern.",
  },
  confirm: {
    newOffer: "Neues leeres Angebot beginnen? Das aktuelle wird verworfen.",
    removePart: "Dieses Teil aus dem Angebot löschen?",
    resetSettings: "Alle Vorgaben auf die Excel-Werte zurücksetzen?",
    clearAll: "Alles auf dieser Seite leeren – beide Angebote, die hochgeladenen Dateien und die gelesenen Details –, um einen neuen Upload zu beginnen? Gespeicherte Angebote bleiben unter „Alle Angebote“.",
  },
  parts: {
    title: "Teile",
    add: "Teil hinzufügen",
    partN: "Teil {n}",
    noNumber: "ohne Nummer",
    pcs: "{n} Stk.",
    missing: "fehlt noch",
    typed: "Angebotspreis",
    calculated: "kalkuliert",
    copy: "Kopieren",
    copyOf: "{name} kopieren",
    delete: "Löschen",
    deleteOf: "{name} löschen",
    clearAll: "Alles leeren – neuer Upload",
    copyTip: "Dieses Teil kopieren",
    deleteTip: "Dieses Teil löschen",
    total: "Angebotswert (Preis × Menge)",
    copySuffix: "(Kopie)",
  },
  work: {
    partOf: "{process} · Teil {n} von {count}",
    newPart: "Neues Teil",
    piecesPerCarrier: "Stück / Warenträger",
    piecesPerHour: "Stück / Stunde",
    carriersPerYear: "Warenträger / Jahr",
    surface: "Oberfläche",
    hooksPerMetre: "Haken / Meter",
    partsPerHour: "Teile / Stunde",
    runtime: "Laufzeit Menge",
    powderPerPart: "Pulver / Teil",
  },
  box: {
    part: "Teil",
    surface: "Oberfläche",
    process: "Verfahren",
    staff: "Personal & Takt",
    remark: "Bemerkung",
    oneTime: "Einmalkosten",
    quantityPowder: "Menge & Pulver",
    hangingChain: "Aufhängung & Kette",
    staffPulver: "Personal",
    masking: "Abdecken",
  },
  ktl: {
    name: "Teilebezeichnung",
    drawingNo: "Zeichnungsnummer",
    paintSpec: "Lackiervorschrift",
    quantity: "Jahresstückzahl / Losgröße",
    layer: "Schichtdicke",
    surface: "Oberfläche",
    surfaceHint: "= {m2} m² (C3)",
    weight: "Stückgewicht",
    thickness: "Materialstärke",
    fromWeight: "Aus Gewicht berechnet",
    takeOver: "In B3 übernehmen",
    beizen: "Beizen",
    guss: "Gußteil",
    masking: "Maskierungen",
    paint: "KTL-Lack",
    loadMinutes: "Zeit Auf/Abspannen pro WT",
    workers: "Mitarbeiter Auf/Abspannen",
    wage: "Kosten Mitarbeiter / Stunde",
    minutesPerCarrier: "Zeit pro Warenträger",
    testCost: "Preis Korrosionsschutztests",
    rackCost: "Gestellbaukosten",
    noStaff: "Ohne Mitarbeiter und Zeit zeigt die Excel keinen Preis („keine Personalkosten“).",
    remarkHint: "Interne Notiz zu diesem Teil – erscheint nicht im Angebot",
  },
  pulver: {
    name: "Teilename",
    customer: "Kunde",
    requestDate: "Anfragedatum",
    description: "Artikelbezeichnung",
    customerNo: "Artikelnummer Kunde",
    osteksNo: "Artikelnummer Osteks",
    material: "Material",
    weight: "Gewicht",
    thickness: "Materialstärke",
    surface: "Oberfläche [cm²]",
    surfaceFromWeight: "Oberfläche [mm²] (beide Seiten)",
    bothSides: "berechnet aus Gewicht und Materialstärke",
    surfaceUsed: "für die Pulvermenge – B20",
    quantity: "Anfragemenge",
    powderPrice: "Pulver-Preis pro kg",
    layer: "Mittlere Schichtdicke",
    length: "Teilelänge",
    perHook: "Teile pro Haken",
    hooksPerMetre: "Haken pro Meter",
    hooksAuto: "berechnet: 1 ÷ (Teilelänge + Zwischenraum)",
    speed: "Kettengeschwindigkeit",
    gap: "Zwischenraum",
    workers: "Anzahl Mitarbeiter",
    wage: "Stundenlohn Mitarbeiter",
    priceWithoutMaterial: "Preis ohne Material",
    plugs: "Anzahl Abstöpselungen",
    tapes: "Anzahl Abklebungen",
  },
  result: {
    offerPrice: "Angebotspreis / Stk.",
    emptyHint: "leer = kalkulierter Preis gerundet",
    view: "Ansicht",
    noStaffCosts: "keine Personalkosten",
    share: "Anteil",
    amount: "Betrag",
    costPerPart: "Kosten pro Teil",
    ktl: {
      price: "Summe / Teil nach Maschinenstunde",
      oldPrice: "nach alter Kalkulation",
      tabMachine: "Maschinenstundensatz",
      tabInfo: "Kennzahlen",
      machineRate: "Maschinenstundensatz",
      carriersPerHour: "Anzahl Warenträger pro Stunde",
      machinePerCarrier: "Maschinenstundensatz pro Warenträger",
      staffPerCarrier: "Personalkosten je Warenträger",
      paint: "KTL-Lack ({paint})",
      pickling: "Beizen ({rate} €/m²)",
      pretreat: "Vorbehandlung ({rate} €/m²)",
      material: "Materialeinsatz",
      masking: "Maskierung",
      casting: "Gußzuschlag",
      machine: "Fertigungskosten (Maschinenstundensatz)",
      staff: "Personalkosten",
      overhead: "Gemeinkosten ({pct})",
      sum: "Summe",
      etz: "zzgl. ETZ ({pct})",
      oldBase: "Preis pro Teil (115 € / Stück pro WT + 0,08 €)",
      oldPickling: "Beizen (Formel nutzt H2 = 0,395 €/m²)",
      oldMasking: "Maskierung pro Teil",
      oldCasting: "Gußzuschlag",
      oldSum: "Summe",
      oldEtz: "zzgl. ETZ (Januar 2024)",
      oldPriceLong: "Summe / Teil nach alter Kalkulation",
      weightPerCarrier: "Gewicht pro Warenträger",
      revenuePerCarrier: "Umsatz pro Warenträger",
      revenuePerM2: "Umsatz pro m²",
      revenuePerYear: "Umsatz pro Jahr (Preis × Menge)",
      area: "Oberfläche",
      partsPerCarrier: "Stück pro Warenträger",
      minutesPerCarrier: "Zeit pro Warenträger",
      utilisation: "Nutzungsgrad",
      piecesPerHour: "Stück pro Stunde",
      carriersPerDay: "Anzahl Warenträger pro Tag",
      carriersPerYear: "Anzahl Warenträger pro Jahr",
      ratePerCarrierTable: "Stundensatz pro Warenträger (Tabelle, 6 WT/h)",
      variablePerCarrier: "variable Kosten pro Warenträger",
      sumPerCarrier: "Summe pro Warenträger",
      secLine: "Teil & Anlage",
      secRevenue: "Warenträger & Umsatz",
      secTable: "Kostentabelle pro Warenträger",
      secTableNote: "zur Info – nicht im Preis",
    },
    pulver: {
      secDefaults: "Kalkulationsvorgaben (nicht ändern!)",
      secInfo: "Zur Info",
      secMachine: "Maschine & Personal",
      tabLine: "Anlage & Info",
      tabMaterial: "Sollumsatz & Material",
      secTarget: "Sollumsatz",
      secPowder: "Pulver",
      usefulHours: "Nutzzeit pro Schicht",
      perShift: "Umsatz pro Schicht",
      perHour: "Umsatz pro Stunde",
      partsPerHour: "Teile pro Stunde",
      runtime: "Laufzeit Anfragemenge",
      runtimeValue: "{min} min = {h} h",
      revenueForQty: "Umsatz Anfragemenge",
      machineRate: "Maschinenstundensatz",
      machinePerPart: "MSS / Stck.",
      workers: "Anzahl Mitarbeiter",
      wage: "Stundenlohn Mitarbeiter",
      wagePerPart: "Lohnkosten pro Stck.",
      target: "Sollumsatz ohne Material",
      materialShareNormal: "Normalmaterialeinsatz in %",
      speed: "Kettengeschwindigkeit",
      powderDensity: "spez. Gewicht",
      powderPerPart: "Menge pro Teil",
      materialPerPart: "Materialkosten pro Teil",
      materialPerShift: "Materialmenge pro Schicht",
    },
  },
  settings: {
    // every calculated value with its formula (tabs "KTL / Powder · Calculation")
    formulas: {
      "tabKtl": "KTL · Berechnung",
      "tabPulver": "Pulver · Berechnung",
      "intro": "So rechnet die Kalkulation – Schritt für Schritt wie in der Excel. Die Zahlen in den Formeln sind die aktuellen Vorgaben; ändern Sie eine Vorgabe, ändert sich die Formel mit.",
      "notInPrice": "zur Info – nicht im Preis",
      "ktl": {
        "sections": {
          "machine": "Maschinenstundensatz (Kostentabelle)",
          "part": "Grundwerte pro Teil",
          "price": "Preis pro Teil – nach Maschinenstundensatz",
          "figures": "Kennzahlen",
          "old": "Alte Kalkulation (Spalte B)",
          "info": "Kostentabelle pro Warenträger"
        },
        "rows": {
          "T9": [
            "Stunden pro Jahr, einschichtig",
            "{hoursPerShift} h pro Schicht × {workingDays} Arbeitstage × {availability} Verfügbarkeit = {hoursOne} h"
          ],
          "L21": [
            "Jahresstunden KTL",
            "{hoursOne} h × {shifts} Schichten = {hoursKtl} h"
          ],
          "L20": [
            "Fixkosten KTL pro Jahr",
            "Summe aller Fixkosten × ihr KTL-Anteil = {fixedKtl}"
          ],
          "L22": [
            "Maschinenstundensatz",
            "Fixkosten KTL ÷ Jahresstunden = {fixedKtl} ÷ {hoursKtl} h = {rate} pro Stunde"
          ],
          "C3": [
            "Oberfläche in m²",
            "Oberfläche in mm² ÷ 1.000.000"
          ],
          "B7": [
            "Stück pro Warenträger",
            "abgerundet ({carrierM2} m² × 1.000.000 ÷ Oberfläche in mm²) – höchstens die Jahresstückzahl"
          ],
          "B16": [
            "Oberfläche aus Gewicht",
            "Gewicht in g × 2000 ÷ (Materialstärke in mm × {density} g/cm³) – nur als Hilfe zum Übernehmen"
          ],
          "F6": [
            "Stück pro Stunde",
            "Stück pro Warenträger × 60 × {utilisation} Nutzungsgrad ÷ {minutes} min"
          ],
          "F9": [
            "Warenträger pro Stunde",
            "60 ÷ {minutes} min = {carriersPerHour}"
          ],
          "F10": [
            "Maschinenstundensatz pro Warenträger",
            "{rate} ÷ {carriersPerHour} Warenträger = {ratePerCarrier}"
          ],
          "F11": [
            "Personalkosten je Warenträger",
            "Zeit Auf/Abspannen in min × Mitarbeiter × {wage} pro Stunde ÷ 60"
          ],
          "F21": [
            "KTL-Lack",
            "D-KTL: {paintDktl} × m² · N-KTL: {paintNktl} × m²"
          ],
          "F22": [
            "Vorbehandlung",
            "normal: {pretreatNormal} × m² · Beizen: {pretreatBeizen} × m²"
          ],
          "F23": [
            "Materialeinsatz",
            "KTL-Lack + Vorbehandlung"
          ],
          "F24": [
            "Maskierung",
            "{masking} × Anzahl Maskierungen"
          ],
          "F25": [
            "Gußzuschlag",
            "nur bei Gußteil: (Preis pro Teil B25 + Beizen B26) × {casting}"
          ],
          "F26": [
            "Fertigungskosten",
            "Maschinenstundensatz pro Warenträger ÷ Stück pro Warenträger"
          ],
          "F27": [
            "Personalkosten",
            "Personalkosten je Warenträger ÷ Stück pro Warenträger"
          ],
          "F28": [
            "Gemeinkosten",
            "(Materialeinsatz + Fertigungskosten + Personalkosten) × {overhead}"
          ],
          "F29": [
            "Summe",
            "Materialeinsatz + Maskierung + Gußzuschlag + Fertigung + Personal + Gemeinkosten"
          ],
          "F30": [
            "zzgl. ETZ",
            "Summe × {etz}"
          ],
          "F32": [
            "Kalkulierter Preis pro Teil",
            "Summe + ETZ – nur wenn Personalkosten > 0 (sonst „keine Personalkosten“)"
          ],
          "B20": [
            "Gewicht pro Warenträger",
            "Stück pro Warenträger × Gewicht in g ÷ 1000 (kg)"
          ],
          "B21": [
            "Umsatz pro Warenträger",
            "Stück pro Warenträger × Summe der alten Kalkulation (B29)"
          ],
          "B22": [
            "Umsatz pro m²",
            "Summe der alten Kalkulation (B29) × 1.000.000 ÷ Oberfläche in mm²"
          ],
          "B23": [
            "Umsatz pro Jahr",
            "Angebotspreis (leer: kalkulierter Preis, gerundet) × Jahresstückzahl"
          ],
          "F33": [
            "Warenträger pro Tag",
            "Jahresstückzahl ÷ ({workingDaysYear} Tage × Stück pro Warenträger)"
          ],
          "F34": [
            "Warenträger pro Jahr",
            "Jahresstückzahl ÷ Stück pro Warenträger"
          ],
          "B25": [
            "Preis pro Teil",
            "{basePerCarrier} ÷ Stück pro Warenträger + {basePerPart}"
          ],
          "B26": [
            "Beizen",
            "nur bei Beizen: {paintDktl} × m² (die Excel nutzt hier den D-KTL-Lackpreis H2)"
          ],
          "B27": [
            "Maskierung pro Teil",
            "{masking} × Anzahl Maskierungen"
          ],
          "B28": [
            "Gußzuschlag",
            "nur bei Gußteil: (B25 + B26) × {casting}"
          ],
          "B29": [
            "Summe",
            "B25 + B26 + B27 + B28"
          ],
          "B32": [
            "Summe/Teil nach alter Kalkulation",
            "Summe × (1 + {etz} ETZ) – nur wenn Personalkosten > 0"
          ],
          "L25": [
            "Stundensatz pro Warenträger (Tabelle)",
            "{rate} ÷ {carriersTable} Warenträger pro Stunde = {ratePerUnit}"
          ],
          "L26": [
            "Variable Kosten pro Warenträger",
            "je variable Kostenart: Betrag × KTL-Anteil ÷ {hoursKtl} h ÷ {carriersTable} – zusammen {variablePerUnit}"
          ],
          "L27": [
            "Summe pro Warenträger",
            "{ratePerUnit} + {variablePerUnit} = {sumPerUnit}"
          ]
        }
      },
      "pulver": {
        "sections": {
          "target": "Sollumsatz (Kalkulationsvorgaben)",
          "surface": "Oberfläche",
          "hanging": "Aufhängung & Durchsatz",
          "price": "Preis pro Teil",
          "info": "Zur Info"
        },
        "rows": {
          "H23": [
            "Sollumsatz ohne Material pro Stunde",
            "{targetBase} × {targetFactor} = {target}"
          ],
          "H7": [
            "Umsatz pro Schicht",
            "{usefulHours} h Nutzzeit × {target} = {perShift}"
          ],
          "B17": [
            "Oberfläche aus Gewicht (mm², beide Seiten)",
            "Gewicht in g × 2000 ÷ (Materialstärke in mm × Dichte des Materials, Stahl {density} g/cm³)"
          ],
          "D20": [
            "Oberfläche in mm²",
            "Oberfläche in cm² × 100"
          ],
          "B25": [
            "Haken pro Meter",
            "1 ÷ (Teilelänge + {gap} m Zwischenraum) – gerechnet wird mit allen Stellen, angezeigt werden zwei (wie in der Excel)"
          ],
          "H10": [
            "Teile pro Stunde",
            "{speed} m/min × 60 × Haken pro Meter × Teile pro Haken"
          ],
          "H11": [
            "Laufzeit Anfragemenge",
            "Anfragemenge × 60 ÷ Teile pro Stunde (in Minuten)"
          ],
          "B29": [
            "Preis ohne Material",
            "{target} ÷ Teile pro Stunde"
          ],
          "B33": [
            "Preis ohne Material inkl. Zusatz",
            "B29 + {plug} × Abstöpselungen + {tape} × Abklebungen"
          ],
          "H27": [
            "Pulvermenge pro Teil",
            "Oberfläche in cm² × Schichtdicke ({layer} µm) × {powderDensity} g/cm³ ÷ ({transfer} × 10.000) – in g"
          ],
          "B34": [
            "Materialeinsatz",
            "Pulvermenge in g × Pulver-Preis pro kg ÷ 1000"
          ],
          "B35": [
            "Preis mit Material",
            "B33 + Materialeinsatz"
          ],
          "B37": [
            "Kalkulierter Preis inkl. ETZ",
            "Preis mit Material × (1 + {etz} ETZ)"
          ],
          "D35": [
            "Materialanteil",
            "Materialeinsatz ÷ Preis mit Material (üblich: {materialShare})"
          ],
          "H12": [
            "Umsatz Anfragemenge",
            "Anfragemenge × Preis ohne Material (B29)"
          ],
          "H17": [
            "Maschinenstundensatz pro Stück",
            "{machineRate} pro Stunde ÷ Teile pro Stunde"
          ],
          "H20": [
            "Lohnkosten pro Stück",
            "{workers} Mitarbeiter × {wage} pro Stunde ÷ Teile pro Stunde"
          ],
          "H30": [
            "Pulvermenge pro Schicht",
            "Pulvermenge pro Teil × Teile pro Stunde × {usefulHours} h ÷ 1000 (kg)"
          ]
        }
      }
    },
    title: "Kalkulationsvorgaben",
    subtitle: "Feste Werte der Excel-Kalkulationen – einmal pflegen, gilt für jedes Angebot.",
    keyRate: "Maschinenstundensatz KTL",
    area: "Bereich",
    tabCosts: "KTL · Kosten & Maschinenstundensatz",
    tabVariable: "KTL · Variable Kosten",
    tabParams: "KTL · Teilekalkulation",
    tabPulver: "Pulver · Vorgaben",
    reset: "{process} auf Excel-Werte zurücksetzen",
    hours: "Ermittlung Stunden p.a. (S5:T14)",
    hoursPerShift: "pro Schicht (T6)",
    workingDays: "Arbeitstage (T7)",
    availability: "Verfügbarkeit (T8)",
    onePerYear: "einschichtig p.a. (T9)",
    shiftsKtl: "Schichten KTL (L21)",
    shiftsPulver: "Schichten Pulver (N21)",
    shiftsSchaeumen: "Schichten Schäumen (P21)",
    carriersPerHour: "Warenträger pro Stunde (T13)",
    chainPerHour: "Meter Kette pro Stunde (T14)",
    col: {
      name: "Bezeichnung (I)",
      amount: "Betrag (J)",
      ktlPct: "KTL % (M)",
      pulverPct: "Pulver % (O)",
      schaeumenPct: "Schäumen % (Q)",
      ktlEur: "KTL € (L)",
      pulverEur: "Pulver € (N)",
      schaeumenEur: "Schäumen € (P)",
      varName: "Bezeichnung (V)",
      varAmount: "Betrag (W)",
      varKtl: "KTL % (Z)",
      varPulver: "Pulver % (AB)",
      varSchaeumen: "Schäumen % (AD)",
      ktlHour: "KTL / Stunde (Y12)",
      ktlPerCarrier: "KTL / WT (Y18)",
      pulverPerMetre: "Pulver / Meter (AA18)",
      schaeumen: "Schäumen (AC18)",
    },
    row: {
      sum: "Summe (Zeile 20)",
      hours: "Jahresstunden (Zeile 21)",
      rate: "Maschinenstundensatz (Zeile 22)",
      ratePerUnit: "Stundensatz pro Warenträger / Meter Kette (Zeile 25)",
      variablePerUnit: "variable Kosten pro WT / Meter (Zeile 26)",
      sumPerUnit: "Summe pro WT / Meter (Zeile 27)",
      variableSum: "Summe pro WT / Meter (Zeile 22)",
    },
    variableNote: "Diese Werte stehen in der Excel in Y22 / L26, fließen aber nicht in den Teilepreis (F21–F32) ein – zur Klärung im Meeting.",
    amountOf: "{name} Betrag",
    shareOf: "{name} {line}",
    costs: {
      f0: "Entlackungskosten",
      f1: "Rückstellung Weihnachtsgeld",
      f2: "Gehälter",
      f3: "Gas",
      f4: "Strom",
      f5: "Reparaturen/Instandhaltung",
      f6: "Stapler Reparaturen",
      f7: "Entsorgungskosten Remondis",
      f8: "ext. Reklamationskosten",
      f9: "Fremdleistungen Speditionen",
      f10: "Factoringgebühren",
      f11: "Sonstige Kosten",
      f12: "AfA",
      f13: "Zinsen (einschl. Factoringzinsen 7318)",
      v0: "Materialeinsatz",
      v1: "Löhne",
      v2: "Fremdleistung Oriones, Grace",
      v3: "Lebenshilfe",
    },
    param: {
      carrierSurfaceM2: "Oberfläche je Warenträger",
      minutesPerCarrier: "Zeit pro Warenträger",
      utilisation: "Nutzungsgrad",
      wagePerHour: "Kosten Mitarbeiter / Stunde",
      overhead: "Gemeinkosten",
      etz: "zzgl. ETZ",
      paintDktl: "D-KTL Lack",
      paintNktlFormula: "N-KTL Lack (Formel F21)",
      paintNktlTable: "N-KTL (Tabelle oben)",
      pretreatNormal: "Vorbehandlung normal",
      pretreatBeizen: "Beizen (neue Kalkulation)",
      maskingPerPoint: "Maskierung pro Stück",
      castingSurcharge: "Gußzuschlag",
      basePerCarrier: "Alt: Betrag pro Warenträger",
      basePerPart: "Alt: Zuschlag pro Teil",
      densitySteel: "spez. Gewicht Stahl",
      usefulHoursPerShift: "Nutzzeit pro Schicht",
      targetBase: "Sollumsatz (Basis)",
      targetFactor: "Faktor ohne Material",
      materialShare: "Normalmaterialeinsatz",
      machineRate: "Maschinenstundensatz",
      workers: "Anzahl Mitarbeiter",
      pulverWage: "Stundenlohn Mitarbeiter",
      chainSpeed: "Kettengeschwindigkeit",
      gapMetres: "Zwischenraum",
      layerUm: "mittlere Schichtdicke",
      powderDensity: "spez. Gewicht Pulver",
      transferEfficiency: "Auftragswirkungsgrad",
      coatingHeight: "Beschichtungshöhe",
      pricePerPlug: "Preis pro Abstöpselung",
      pricePerTape: "Preis pro Abkleben",
    },
    note: {
      alsoB26: "B26 (Beizen alt) nutzt ebenfalls H2",
      h3Shows: "H3 zeigt 0,19",
      notCalculated: "wird nicht gerechnet",
      textSays010: "Text sagt 0,10",
      displayOnly: "nur Anzeige",
      infoOnly: "nur zur Info",
      inNoFormula: "in keiner Formel",
    },
  },
  offer: {
    title: "Kunde & Angebot",
    subtitleKtl: "KTL-Angebot – Empfänger, Nummern und Texte des Anschreibens.",
    subtitlePulver: "Pulver-Angebot – Empfänger, Nummern und Texte des Anschreibens.",
    textsNote: "Die Texte gelten für das Anschreiben auf {language}.",
    recipient: "Empfänger",
    company: "Firma",
    person: "Ansprechpartner (Herr / Frau …)",
    personPlaceholder: "Herr Michel",
    address: "Adresse",
    addressPlaceholder: "Straße und Nr.\nPLZ Ort",
    offerSection: "Angebot",
    project: "Projekt",
    offerNo: "Angebot Nr.",
    requestDate: "Anfrage vom",
    offerDate: "Angebotsdatum",
    calculatedBy: "kalkuliert von",
    spec: "Spezifikation",
    notes: "Hinweise im Anschreiben",
    terms: "Konditionen",
    label: "Bezeichnung",
    noteN: "Hinweis {n}",
    resetTexts: "Standardtexte wiederherstellen",
    languageName: "Deutsch",
  },
  // opening an upload's email and ZIP files, and what can go wrong there -
  // each message says what happened and what to do
  unpack: {
    opening: "E-Mail / ZIP- / 7z- / RAR-Dateien werden geöffnet und nach Zeichnungen und STEP-Dateien durchsucht …",
    fromEmail: "aus der E-Mail",
    fromZip: "aus {file}",
    zipDamaged: "{file}: Die ZIP-Datei ließ sich nicht öffnen – sie ist beschädigt oder mit Passwort geschützt. Bitte am Computer entpacken und die Dateien daraus hochladen.",
    zipEmpty: "{file}: Keine Zeichnung (PDF, PNG, JPG, TIFF) und keine STEP-Datei (.stp, .step) enthalten – nichts daraus gelesen.",
    zipTooBig: "{file}: Entpackt größer als {max} MB – bitte am Computer entpacken und die Zeichnungen und STEP-Dateien direkt hochladen.",
    archiveDamaged: "{file}: Das Archiv ließ sich nicht öffnen – es ist beschädigt oder keine echte 7z- / RAR-Datei. Bitte den Kunden um erneutes Senden bitten oder am Computer entpacken und die Dateien daraus hochladen.",
    archivePassword: "{file} ist mit Passwort geschützt. Bitte beim Kunden das Passwort erfragen, am Computer entpacken und die Zeichnungen und STEP-Dateien daraus hochladen.",
    archivePartly: "{file}: Einige Dateien darin sind beschädigt und ließen sich nicht entpacken – die übrigen wurden gelesen. Für die fehlenden bitte den Kunden um erneutes Senden bitten.",
    archiveNoReader: "{file}: Das 7-Zip-Programm konnte in diesem Browser nicht geladen werden. Bitte die Seite neu laden und erneut versuchen oder die Datei am Computer entpacken und die Dateien daraus hochladen.",
    emailNotReadable: "{file}: Die Dateien in dieser E-Mail konnten nicht gelesen werden (die Datei ist evtl. beschädigt). Zeichnungen / STEP-Dateien bitte aus Outlook speichern und direkt hochladen. Firma und Ansprechpartner werden trotzdem aus der E-Mail gelesen.",
    emailTooBig: "{file} ist größer als 30 MB – Zeichnungen / STEP-Dateien bitte aus Outlook speichern und direkt hochladen.",
    emailFilesTooBig: "{file}: Die Anhänge sind zusammen zu groß (über 22 MB), um weitergegeben zu werden. Zeichnungen / STEP-Dateien (oder die ZIP / 7z) bitte aus Outlook speichern und zusammen mit der E-Mail hochladen. Firma und Ansprechpartner werden trotzdem aus der E-Mail gelesen.",
    emailOffline: "{file}: Der Server war nicht erreichbar, die Dateien in der E-Mail wurden nicht gelesen. Bitte prüfen, ob das Backend läuft, und erneut hochladen.",
    oneEmail: "Nur eine E-Mail pro Upload – nicht verwendet: {files}. Bitte in einem neuen Angebot hochladen.",
    fileTooBig: "{file} ist größer als {max} MB und wurde ausgelassen – bitte eine kleinere Datei hochladen.",
    tooManyDrawings: "Dieses Angebot kann noch {max} Zeichnung(en) aufnehmen – nicht gelesen: {files}. Dafür bitte ein neues Angebot beginnen.",
    tooManySteps: "Höchstens {max} STEP-Dateien pro Upload – nicht gelesen: {files}. Bitte in einem zweiten Schritt hochladen.",
    ignored: "Nicht verwendet (lesbar sind nur Zeichnungen, E-Mails, STEP-Dateien und ZIP- / 7z- / RAR-Archive): {files}.",
  },
  // what went wrong in the background (Work Place) and the crash guard
  notice: {
    drawingNotStored: "Die Zeichnung wurde gelesen und eingetragen, konnte aber nicht gespeichert werden (Datenbank nicht erreichbar). Mit „Speichern“ wird das Angebot trotzdem gespeichert.",
    customerNotRead: "Die E-Mail wurde angehängt, aber Firma, Ansprechpartner, Adresse und Mengen konnten nicht daraus gelesen werden – bitte selbst eintragen.",
    emailNoCalculation: "Diese E-Mail enthält keine Berechnungsdaten (Gewicht, Dicke, Oberfläche …). Firma, Ansprechpartner, Adresse, Anfragedatum und Menge werden daraus übernommen – für die Berechnung bitte die Zeichnung oder STEP-Datei hochladen.",
    drawingLimit: "Ein Angebot kann höchstens 8 Zeichnungen speichern – diese wurde eingetragen, aber nicht als Zeichnung gespeichert.",
    offerNotFound: "Dieses Angebot gibt es nicht mehr (in „Alle Angebote“ gelöscht?). Das zuletzt bearbeitete Angebot bleibt geöffnet.",
    saveFailed: "Das Angebot wurde nicht gespeichert – die Datenbank war nicht erreichbar. Ihre Eingaben bleiben erhalten; bitte gleich erneut speichern.",
    offerNotLoaded: "Das Angebot konnte nicht geladen werden (Datenbank nicht erreichbar). Bitte später erneut öffnen.",
    close: "Hinweis schließen",
  },
  crash: {
    title: "Das Angebot konnte nicht angezeigt werden",
    text: "Beim Anzeigen ist ein Fehler aufgetreten. Neu laden behebt das meistens; sonst ein neues Angebot beginnen – gespeicherte Angebote und Zeichnungen bleiben in „Alle Angebote“.",
    reload: "Neu laden",
    reset: "Neues Angebot beginnen",
  },
  // Powder letter: the texts of "Angebot 32484-00014", shown in the layout of
  // Document Preview (KTL keeps Document Preview's own texts). withSpecNote is
  // the line Document Preview shows for "With specification".
  letter: {
    pulver: {
      spec: [
        ["Vorbehandlung", "Entfetten, Eisenphosphatieren, VE-Spülen"],
        ["Beschichtung", "Pulverbeschichtung Verkehrsweiß glatt, matt RAL9016, FreiLacke"],
        ["Schichtdicke", "60 – 120 µm"],
      ],
      paragraphs: [
        "Die Machbarkeit bzw. erzielbare Qualität der Beschichtung können wir erst nach Erhalt von ersten Musterteilen und nach Durchführung von Lackierversuchen festlegen.",
        "Nach Erhalt einer Verpackungsvorschrift und nach Prüfung des Verpackungsaufwandes behalten wir uns eine Angebotsprüfung vor.",
        "Geometrie- und prozessbedingt kann es an dem angebotenen Teil zur von uns nicht beeinflussbaren Lackanhäufungen und Lackläufern kommen. Ein Nacharbeiten der Merkmale ist nicht im Angebot enthalten.",
        "Anteilige Einmalkosten für einen Erstmusterprüfbericht nach VDA bzw. PPAP: 500,- €. Bei Erhalt des Serienauftrags keine. Sonderprüfungen werden nach Aufwand berechnet.",
      ],
      withSpecNote: "Der Angebotspreis versteht sich inkl. Abdeckungen jedoch ohne Überprüfung von Gewindegängigkeiten/Passgenauigkeiten und Funktionsprüfungen. Für eventuell notwendige Prüfungen fallen zusätzliche Kosten an.",
      terms: [
        ["Anlieferung", "Frei Haus Elterlein, Am Gansberg 2"],
        ["Rücklieferung", "Ab Werk Elterlein, Am Gansberg 2"],
        ["Verpackung", "lagenweise in kostenlos beigestellten sauberen kundeneigenen Behältern, Behälter stapelbar."],
        ["Lieferzeit", "ca. 10 – 15 Arbeitstage nach Wareneingang und Klärung aller offenen Fragen bzw. nach besonderer Vereinbarung"],
        ["Zahlung", "30 Tage netto"],
        ["Angebotsgültigkeit", "freibleibend"],
      ],
    },
  },
  // What the enquiry email said (Work Place's right panel, under the drawing)
  email: {
    "sectionTitle": "Aus der E-Mail",
    "reading": "E-Mail wird gelesen (Text und Bilder) … das dauert etwa 1–2 Minuten.",
    "error": "Die E-Mail konnte nicht gelesen werden – bitte die Angaben selbst eintragen.",
    "customer": "Kunde",
    "company": "Firma",
    "person": "Ansprechpartner",
    "address": "Adresse",
    "forPart": "Zu diesem Teil",
    "unmatched": "In der E-Mail, keinem Teil sicher zugeordnet (bitte prüfen):",
    "nothingForPart": "Die E-Mail nennt zu diesem Teil nichts Weiteres.",
    "images": "{n} Bild(er) aus der E-Mail mitgelesen",
    "notStored": "Die E-Mail konnte nicht gespeichert werden (Datenbank nicht erreichbar)."
  },
  // STEP (3D) files - read with OpenCascade, no AI (services/step_reader.py)
  step: {
    "dropLine": "+ 3D-Datei (optional: .step, .stp) · ZIP- / 7z- / RAR-Dateien werden geöffnet",
    "reading": "Wird gelesen …",
    "material": "Material",
    "mat": {
      "steel": "Stahl",
      "stainless": "Edelstahl",
      "aluminium": "Aluminium",
      "cast_iron": "Guss",
      "zinc": "Zink"
    },
    "err": {
      "wrong_type": "Bitte eine .step- oder .stp-Datei hochladen.",
      "too_big": "Die Datei ist zu groß (max. 80 MB, mit dem STEP-Leser 500 MB).",
      "too_complex": "Dieses Teil ist zu komplex für den Arbeitsspeicher des Servers – das Lesen wurde abgebrochen, damit der Server weiterläuft.",
      "too_slow": "Das Lesen hat zu lange gedauert und wurde abgebrochen.",
      "not_readable": "Die Datei konnte nicht als STEP gelesen werden.",
      "no_geometry": "Die STEP-Datei enthält keine Geometrie.",
      "http": "Fehler {status}",
      "unavailable": "Der STEP-Leser ist auf dem Server gerade nicht verfügbar.",
      "network": "Server nicht erreichbar."
    },
    "warn": {
      "surfaces_only": "Nur Flächen, kein Volumenkörper – Gewicht und Materialstärke können nicht berechnet werden.",
      "surfaces_skipped": "{count} reine Fläche(n) ohne Dicke (z. B. Beschriftungsfeld) – blass gezeigt, nicht mitgerechnet.",
      "bodies_merged": "Die Datei enthält {count} Körper (z. B. Blech + Mutter) – als ein Teil zusammengerechnet."
    },
    "viewerHelp": "Ziehen = drehen · Mausrad = zoomen · rechte Maustaste = verschieben",
    "viewerReset": "Ansicht zurücksetzen",
    "ktl": "KTL",
    "powder": "Pulver",
    "partName": "Teilebezeichnung",
    "drawingNo": "Zeichnungsnummer",
    "surface": "Oberfläche",
    "unitWeight": "Stückgewicht",
    "weight": "Gewicht",
    "thickness": "Materialstärke",
    "partLength": "Teilelänge",
    "view3d": "3D-Ansicht",
    "dimWidth": "B",
    "showDims": "Maße anzeigen",
    "cadColors": "CAD-Farben",
    "pickHelp": "Klick auf eine Fläche = messen · Strg+Klick = weitere Flächen dazunehmen · Klick ins Leere = Auswahl aufheben",
    "selNone": "Noch keine Fläche gewählt – klicken Sie im 3D-Bild auf eine Fläche.",
    "selTitle": "Ausgewählte Flächen: {count}",
    "selSum": "Summe",
    "selClear": "Auswahl aufheben",
    "selMore": "… und {count} weitere (in der Summe enthalten)",
    "colBody": "Körper",
    "colType": "Art der Fläche",
    "colArea": "Fläche mm²",
    "colLocalT": "Materialdicke dort mm",
    "localTHint": "Materialdicke = gemessen von der Fläche senkrecht in das Material hinein, bis es wieder herauskommt. Bei Bohrungswänden ist das der Steg bis zur nächsten Kante.",
    "colColor": "Farbe",
    "noColor": "(ohne Farbe)",
    "notCountedShort": "nicht mitgerechnet",
    "face": {
      "plane": "Ebene Fläche",
      "hole": "Bohrung Ø {d} mm",
      "innerCyl": "Innen-Rundung R {r} mm (Ø {d}) · {deg}°",
      "outerFull": "Außenzylinder Ø {d} mm",
      "outerCyl": "Außen-Rundung R {r} mm · {deg}°",
      "torus": "Rundung (Torus) R {r} mm",
      "sphere": "Kugelfläche R {r} mm",
      "cone": "Kegelfläche · halber Winkel {a}°",
      "freeform": "Freiformfläche",
      "other": "Sonstige Fläche"
    },
    "colorMode": "Farben:",
    "bodyColors": "Körper",
    "thicknessColors": "Materialstärke",
    "thickVerdict": {
      "sure": "Sicher",
      "likely": "Wahrscheinlich",
      "unsure": "Unsicher"
    },
    "thickLegendSheet": "= gemessene Blechstärke",
    "thickLegendOther": "andere Stärke",
    "thickLegendAcross": "Kanten / Bohrungswände (längs gemessen)",
    "thickLegendNone": "nicht messbar",
    "summaryTitle": "Ergebnis",
    "rowSurface": "Oberfläche",
    "rowWeight": "Gewicht ({material})",
    "rowThickness": "Materialstärke",
    "rowSize": "L × B × H",
    "thickSureBends": "gemessen, {n} Biegungen bestätigen",
    "thickSurePairs": "gemessen, ebene Flächen bestätigen",
    "thickLikelyShort": "gemessen, nicht bestätigt – bitte prüfen",
    "thickUnsureShort": "kein einheitliches Blech – bitte prüfen",
    "compareTitle": "Vergleich Oberfläche",
    "compareExact": "Exakt (aus STEP)",
    "compareExcel": "Excel-Formel",
    "compareFormula": "= 2 × {w} g ÷ ({rho} g/cm³ × {tcm} cm)",
    "compareDiff": "Unterschied",
    "compareDiffHow": "– v. a. Schnittkanten und Bohrungswände, die die Excel-Formel nicht kennt",
    "viewsLabel": "Ansichten",
    "view": {
      "iso": "Iso",
      "front": "Vorne",
      "back": "Hinten",
      "left": "Links",
      "right": "Rechts",
      "top": "Oben",
      "bottom": "Unten"
    },
    "tag": "STEP",
    "tab": "STEP",
    "bar": {
      "open": "STEP-Dateien",
      "needsPart": "Eine STEP-Datei passt zu keinem Teil – unter „STEP-Dateien“ zuordnen"
    },
    "dialog": {
      "title": "STEP-Dateien (3D)",
      "needsPart": "zuordnen",
      "loading3d": "3D-Ansicht wird geladen …"
    },
    "card": {
      "title": "STEP-Datei (3D)",
      "reading": "STEP-Datei wird gelesen … große Dateien dauern bis ca. 30 s",
      "open3d": "3D-Ansicht öffnen",
      "assignTitle": "Bitte zuordnen",
      "assignHint": "Diese STEP-Datei passt zu keiner Zeichnung. Zu welchem Teil gehört sie?",
      "assignPick": "Teil wählen …",
      "assignKeep": "Als eigenes Teil behalten",
      "mismatchTitle": "Zeichnung weicht von der STEP-Datei ab",
      "mismatchRow": "{field}: Zeichnung {drawing} · STEP {step} ({diff} %)",
      "useDrawing": "Zeichnungswert übernehmen",
      "useStep": "STEP-Wert übernehmen",
      "close": "Schließen"
    },
    "model": {
      "saving": "3D-Modell wird gespeichert …",
      "savedUntil": "3D-Modell gespeichert – wird am {date} automatisch gelöscht. Die Werte bleiben im Angebot.",
      "notSaved": "Das 3D-Modell wurde nicht gespeichert: {reason} Es bleibt sichtbar, bis diese Seite geschlossen wird.",
      "saveFailed": "{file}: Das 3D-Modell wurde nicht gespeichert. {reason} Die Werte sind nicht betroffen.",
      "restored": "{file}: Die 3D-Ansicht ist wieder im Teil, die Werte wurden nicht geändert. Bitte das Angebot speichern.",
      "never": "Zu dieser STEP-Datei ist kein 3D-Modell gespeichert. Bitte erneut hochladen – sie kommt wieder in dieses Teil.",
      "uploadAgain": "Bitte die STEP-Datei erneut hochladen – sie kommt wieder in dieses Teil.",
      "retry": "Erneut versuchen",
      "err": {
        "network": "Der Server ist nicht erreichbar.",
        "storage": "Der Speicher antwortet gerade nicht.",
        "unavailable": "Der Speicher für 3D-Modelle ist auf diesem Server nicht verfügbar.",
        "too_big": "Das 3D-Modell ist zu groß zum Speichern.",
        "damaged": "Das 3D-Modell ist beschädigt.",
        "unsupported": "Dieser Browser ist dafür zu alt.",
        "not_found": "Das 3D-Modell ist nicht mehr gespeichert.",
        "expired": "Das 3D-Modell wurde nach 30 Tagen automatisch gelöscht.",
        "viewer": "Die 3D-Ansicht konnte nicht gestartet werden. Bitte die Seite neu laden."
      }
    },
    "notice": {
      "failed": "{file}: {reason}",
      "tooMany": "Höchstens {max} STEP-Dateien auf einmal – {skipped} Datei(en) wurden nicht gelesen."
    },
    "progress": "STEP-Datei wird gelesen",
    "phase_upload": "STEP-Datei wird hochgeladen ({percent} %)",
    "phase_queued": "STEP-Leser wird gestartet …",
    "phase_running": "STEP-Datei wird gelesen",
    "phase_wait": "Wartet auf die vorige STEP-Datei …",
    "phase_direct": "STEP-Datei wird gelesen",
    "parallel": "{count} STEP-Dateien werden gleichzeitig gelesen",
    "doneOf": "{done} von {total} fertig",
    "preparing": "STEP-Dateien werden vorbereitet …",
    "finishing": "Teile werden ins Angebot übernommen …",
    "time": {
      "left": "noch {time}",
      "over": "dauert länger als erwartet – komplexe Teile brauchen mehr Zeit, läuft noch",
      "large": "Große Datei – das dauert meist {time}, bitte diesen Tab offen lassen, bis es fertig ist.",
      "largeMany": "Große Dateien – zusammen dauert das meist {time}, bitte diesen Tab offen lassen, bis es fertig ist.",
      "underMinute": "weniger als eine Minute",
      "minutes": "ca. {n} Min.",
      "minuteRange": "{low}–{high} Min."
    }
  },
};

export default de;
