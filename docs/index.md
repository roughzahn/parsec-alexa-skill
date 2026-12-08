# Datenschutzhinweise – Parsec Media

**Stand: 8. Dezember 2026**

Parsec Media ist eine private Alexa-Skill-Integration für eine selbst betriebene Parsec-Musikbibliothek. Diese Hinweise beschreiben, welche Daten bei der Nutzung der Skill durch die Skill-Integration verarbeitet werden. Die Datenverarbeitung durch Amazon Alexa selbst unterliegt zusätzlich den Datenschutzhinweisen und Einstellungen von Amazon.

## 1. Verantwortlichkeit und Kontakt

Parsec Media ist für die private Nutzung mit einer selbst betriebenen Parsec-Installation vorgesehen. Verantwortlich für die Verarbeitung auf der Parsec-Seite ist der Betreiber dieser Parsec-Installation.

Für Fragen zur Verarbeitung durch den Parsec-Skill kann der Projektbetreiber über sein [GitHub-Profil](https://github.com/roughzahn) kontaktiert werden.

## 2. Welche Daten verarbeitet werden

Bei einer Anfrage an Parsec Media können insbesondere folgende Informationen verarbeitet werden:

- **Sprachbefehle und Suchbegriffe:** von Alexa erkannte Texte, zum Beispiel ein gewünschter Titel, Künstler oder Musikstil.
- **Alexa-Anfrageinformationen:** Intent, erkannte Eingabefelder (Slots), Spracheinstellung und Zeitstempel.
- **Geräte- und Sitzungskennungen:** eine von Alexa bereitgestellte Echo-Gerätekennung sowie Sitzungs- oder Wiedergabekennungen. Sie werden benötigt, um Wiedergabe und Warteschlange dem richtigen Echo-Gerät zuzuordnen.
- **Wiedergabeinformationen:** angeforderte Titel, Künstler, Playlist-Aktionen und Statusereignisse wie Start, Pause, Fortsetzen oder Stoppen.
- **Diagnoseinformationen:** unter anderem erkannter Befehl, Ergebnisstatus und die von Parsec zurückgegebenen Suchtreffer. Diese Informationen helfen dabei, Fehler und unerwartetes Verhalten der Skill zu untersuchen.

Die Skill benötigt keinen Zugriff auf das Amazon-Passwort. Sie verarbeitet auch keine Zahlungsdaten.

## 3. Zweck der Verarbeitung

Die Daten werden ausschließlich verwendet, um:

- Sprachbefehle zu verstehen und Musiksuchen an Parsec weiterzugeben,
- die Wiedergabe auf dem angesprochenen Echo-Gerät zu starten und zu steuern,
- Playlists auf der Parsec-Installation aufzulisten, anzulegen oder abzuspielen,
- den aktuell wiedergegebenen Titel zu ermitteln und
- technische Fehler zu diagnostizieren.

## 4. Übermittlung und beteiligte Dienste

Die Verarbeitung erfolgt über folgende Dienste:

- **Amazon Alexa:** nimmt Sprachbefehle entgegen und stellt der Skill die von Alexa erkannten Anfrageinformationen bereit. Amazon verarbeitet Sprache und Alexa-Kontodaten nach den eigenen Datenschutzbestimmungen.
- **AWS Lambda (Region eu-west-1, Irland):** führt den kleinen Skill-Adapter aus und leitet erforderliche Anfragen an das konfigurierte Parsec Gateway weiter.
- **Parsec Gateway:** verarbeitet Suchanfragen, Wiedergabesitzungen, Playlist-Aktionen und Diagnoseereignisse auf der vom Betreiber selbst verwalteten Server-Infrastruktur.

Die Skill leitet Audiostreams nicht über AWS Lambda. Das Echo-Gerät ruft die kurzlebige Stream-Adresse direkt beim Parsec Gateway ab.

## 5. Speicherung und Aufbewahrung

Die Skill übermittelt Diagnoseereignisse an das Parsec Gateway. Dazu können erkannte Befehle, Suchtreffer, Wiedergabeinformationen und Zeitstempel gehören. Die Speicherung und Löschung dieser Daten richtet sich nach der Konfiguration und den Aufbewahrungsregeln der jeweiligen Parsec-Installation.

AWS Lambda schreibt technische Ausführungs- und Fehlerprotokolle in AWS CloudWatch. Die Aufbewahrungsdauer dieser Protokolle hängt von der AWS-Konfiguration des Betreibers ab.

Die Skill selbst betreibt keine separate Nutzer-Datenbank und legt kein eigenes Nutzerkonto an.

## 6. Weitergabe und Werbung

Die Daten werden nicht verkauft und nicht für personalisierte Werbung durch den Parsec-Skill verwendet. Eine Übermittlung an Amazon, AWS und das konfigurierte Parsec Gateway erfolgt nur im beschriebenen Umfang, der für den Betrieb der Skill und die technische Fehleranalyse erforderlich ist.

## 7. Sicherheit

Die Kommunikation zwischen Skill, AWS und Parsec Gateway erfolgt über HTTPS. Die Verbindung zum Parsec Gateway wird zusätzlich durch ein separates Zugriffstoken geschützt. Wiedergabe-Stream-Adressen sind kurzlebig.

## 8. Rechte und Anfragen

Für Auskunfts-, Berichtigungs- oder Löschanfragen zu Daten, die auf der Parsec-Installation verarbeitet werden, wende dich bitte an den Betreiber dieser Installation. Für Daten, die Amazon im Rahmen von Alexa verarbeitet, nutze bitte die Datenschutz- und Kontoeinstellungen sowie die Datenschutzinformationen von Amazon.

---

Diese Hinweise beziehen sich auf die Parsec Media Skill-Integration. Sie ersetzen nicht die Datenschutzhinweise von Amazon oder die Informationen des Betreibers der jeweiligen Parsec-Installation.
