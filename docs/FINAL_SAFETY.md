# GAME25 · zabezpieczenie wersji przyjętej 15.12.2026

[Instrukcja administratora i checklista na 14 osób](ADMIN_EVENT.md) · [Odbiór produkcyjny](acceptance-2026-12-15/README.md)

**Wniosek.** Prowadzący może obsłużyć typowe awarie przy dostępnym Supabase. Nie każdą grę da się dokończyć bez udziału osoby, która utraciła dostęp. Nie ma trybu offline ani automatycznego zatrzymania gry przy utracie sieci przez grupę. Przed wydarzeniem warto przygotować zapasowy internet i telefon. Administrator nie może wykonać za gracza jego tajnej decyzji.

## Ryzyka dla prowadzącego

- **Połączenie i czas.** Powrót do karty, odświeżenie i odzyskanie sieci wywołują odczyt serwera. Zamknięcie panelu nie wstrzymuje Cron. Pauza wymaga połączenia i potwierdzenia serwera. Dodanie czasu nie zastępuje pauzy. 00:00 przy braku obowiązkowych wyborów może być prawidłowe.
- **Zmiana telefonu.** Odzyskanie przenosi tę samą tożsamość. Reset dostępu natychmiast unieważnia stary dostęp i kod. Przy utracie jednorazowego kodu przed przekazaniem trzeba ponowić reset po weryfikacji osoby. Sam kod pokoju nie służy do przejęcia gracza.
- **Brak decyzji.** Można wymusić zamknięcie części głosowań i cen, pomijając braki. Skutkiem może być inny wynik. W Wyścigu panel pokazuje wymuszenie w fazie ruchu, lecz serwer odrzuca tę czynność. Dla kart Dyktatora, nagrody Targu i wyborów Buntu także nie ma zastępstwa. Poza odzyskaniem sesji pozostaje oczekiwanie albo anulowanie, jeśli jeszcze dozwolone.
- **Pominięcie i koniec.** Nie trzeba uruchamiać wszystkich gier. Anulowanie przekreśla dorobek tej konkurencji. Tylko Mniejszość i Targ mogą rozliczyć część ujawnionych rund. Po ustaleniu zwycięzcy Dyktatora lub zaksięgowaniu Wyścigu i Buntu anulowanie jest blokowane. Aktywną grę trzeba zakończyć lub anulować przed zakończeniem turnieju.
- **Pomylenie pokoju.** Pierwszy pokój testowy można utworzyć jednym kliknięciem w sąsiedniej sekcji. Panel pamięta wybór. Weryfikuj kod i oznaczenie przed pokazaniem QR. Serwer sprawdza flagę is_test dla botów, scenariuszy i szybkiego profilu. Nie ma przycisku zamiany istniejącego turnieju właściwego na testowy. Runda próbna i ręczny tryb Mniejszości są osobnymi, dostępnymi także w grze właściwej opcjami.
- **Czasy.** Katalog pięciu gier odczytany z Supabase oraz migracje odpowiadają udokumentowanym czasom nowych gier automatycznych w tabeli instrukcji. W Mniejszości katalogowe 120/45 i wartości pośrednie z prepare nie są końcowymi czasami. Wyzwalacz z 034–035 ustawia 20/180/15/30. W Dyktatorze od wersji 3 nie ma dodatkowych 30 s na nominację ani starych automatycznych plansz po ujawnieniu Dyktatora. Ustaw szybki test jest chronione, ale zwykła edycja przed startem pozwala ręcznie skrócić czasy. Nie ma gwarancji zgodności ręcznie zmienionej lub starej instancji z nowymi domyślnymi parametrami.

## Wieloklik, odświeżanie i Wstecz

Blokada trwającej akcji w useAction, identyfikatory żądań, kontrola wersji i fazy, ograniczenia decyzji oraz klucz księgi (gra, uczestnik) chronią przed ponownym rozliczeniem. Nie znaleziono ścieżki, w której samo odświeżenie lub Wstecz usuwa zaksięgowane punkty. Telefon może utracić niezapisany wybór, a przeglądarka opuścić ekran. Po utracie odpowiedzi najpierw sprawdź stan. Nowe kliknięcie po odświeżeniu może być nowym poleceniem.

Nie ma ogólnego cofania. Ponowne dodanie 30 s może zadziałać ponownie. Start przygotowanej gry blokuje ustawienia. Zakończenie prezentacji zasad Wyścigu i pominięcie prezentacji finału nie mają drugiego pytania. Potwierdzenie zakończenia turnieju jest ostateczne. Uzasadnienie anulowania jest zarazem zatwierdzeniem. Nie używaj przycisku Wstecz jako anulowania.

## Zakres

Przegląd statyczny widoków AdminView, AdminRoom, EngineAdmin, PlayView, PlayerSettings, AutomationDiagnostics, obsługi żądań i migracji do 039 oraz odczyt katalogu czasów. Bez zmian aplikacji, infrastruktury i konfiguracji, bez kolejnego turnieju ani testu na fizycznych urządzeniach. Zachowane wyniki odbioru dokumentują wcześniejszy przebieg. Lokalny Git obejmuje źródła, pliki audio, migracje, narzędzia i dokumentację. Dane środowiskowe oraz prywatne artefakty testów pozostają poza zapisem.
