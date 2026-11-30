ROLES = ("admin", "mitarbeiter", "benutzer")

ALL_PERMISSIONS = {
    "shifts.view": "Dienstplan ansehen",
    "shifts.manage": "Dienstplan erstellen und bearbeiten",
    "availability.manage": "Verfügbarkeit anderer Personen sehen und pflegen",
    "swap.request": "Schichttausch anfragen und annehmen",
    "leave.request": "Urlaub beantragen",
    "leave.approve": "Urlaub genehmigen",
    "time.clock": "Ein- und Ausstempeln",
    "time.approve": "Arbeitszeiten prüfen und freigeben",
    "users.view": "Mitarbeiterliste ansehen",
    "users.manage": "Mitarbeiter und Personalakten verwalten",
    "contracts.templates": "Vertragsvorlagen (PDF) hochladen und Ausfüllfelder festlegen",
    "roles.manage": "Rollen und Rechte verwalten",
    "reports.view": "Berichte und Lohnvorbereitung (Stunden)",
    "reports.wages": "Lohnkosten in Berichten und CSV sehen (Bruttobeträge)",
    "chat.use": "Team-Chat nutzen",
    "tasks.do": "Eigene Aufgaben sehen und abhaken",
    "tasks.create": "Aufgaben anlegen und zuweisen (eigene bearbeiten)",
    "tasks.manage": "Alle Aufgaben und Checklisten-Vorlagen verwalten",
    "tasks.stats": "Aufgaben-Statistik (nach Abteilung und Aufgabe)",
    "tasks.stats_people": "Aufgaben-Statistik pro Person",
    "documents.view": "Dokumente ansehen (eigene und Firmendokumente)",
    "documents.manage": "Dokumente aller Personen verwalten",
    "health.view": "Gesundheitsdaten sehen (Atteste, Krankmeldungen, Krankheitstage) – DSGVO Art. 9",
    "settings.manage": "Einstellungen ändern",
    "design.expert": "Expert-Design: eigene Farben und Designs wählen",
    "admin.audit": "Protokolle und Systeminformationen",
    "admin.backup": "Backups verwalten",
}

# "benutzer" = Schichtmitarbeiter, "mitarbeiter" = Planer/Büro, "admin" = alles (fest verdrahtet)
DEFAULT_ROLE_PERMISSIONS = {
    "benutzer": ["shifts.view", "swap.request", "leave.request", "time.clock", "chat.use", "documents.view", "tasks.do"],
    "mitarbeiter": [
        "shifts.view", "shifts.manage", "availability.manage", "swap.request", "leave.request", "leave.approve",
        "time.clock", "time.approve", "users.view", "reports.view", "chat.use", "documents.view",
        "tasks.do", "tasks.create", "tasks.manage", "tasks.stats",
    ],
}
