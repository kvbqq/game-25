# GAME25 | Instrukcje dla agenta programistycznego

GAME25 to robocza nazwa prywatnego turnieju urodzinowego 19.12.2026, dla 12-15 uczestników. Nazwa prezentowana graczom ma być konfigurowalna. Dokumenty w `docs/` są źródłem wymagań; odróżniaj decyzje ustalone od propozycji roboczych. Nie traktuj parametrów roboczych jako ostatecznie zatwierdzonych.

## Zasady pracy

- Przed zmianami przeczytaj ten plik oraz odpowiednie dokumenty w `docs/`. Nie zmieniaj zasad gier samodzielnie. Wypisz sprzeczności i pytania, jeśli blokują implementację danego modułu. Nie blokuj fundamentu z powodu otwartych pytań o późniejsze gry.
- Pracuj małymi etapami. Po każdym etapie podaj zmienione pliki, polecenia uruchomienia, rzeczywiście wykonane testy, wyniki i ograniczenia. Nie deklaruj testów, których nie uruchomiono.
- Nie wprowadzaj zbędnych zależności, mikroserwisów, AI w działaniu gry ani rozbudowanej oprawy przed stabilnym MVP.
- Używaj TypeScript w trybie strict. Oddziel czystą logikę rozliczeń od UI i dostępu do danych. Zapisuj parametry gry w wersjonowanej konfiguracji instancji, blokowanej po rozpoczęciu.
- Rozgrywka ma stan autorytatywny po stronie serwera. Klient nie może sam przyznawać punktów, losować rzeczywistych tajnych ról ani wymuszać przejścia faz. Waliduj uprawnienia, fazę, limity, zasoby i przynależność do instancji po stronie serwera.
- Administrator jest również graczem: panel administracyjny nie ma dostępu do tajnych ról, głosów, kart ani niejawnych akcji przed dozwolonym ujawnieniem. Publiczny ekran i telefon dostają tylko właściwą projekcję stanu. Nie pobieraj wszystkich tajemnic i nie ukrywaj ich jedynie w CSS.
- Bez kluczy service_role, sekretów i kodów dostępu w bundlu, repozytorium i logach. Pliki `.env.local` i inne lokalne sekrety mają być ignorowane przez Git. `.env.example` zawiera wyłącznie nazwy zmiennych i fikcyjne wartości.
- Głosowanie i rozliczenia muszą być odporne na ponowienie żądania, wieloklik, równoczesne żądania i odświeżenie. Jedna logiczna akcja nie może naliczyć wyniku dwa razy.
- Od etapu 3.5 serwer domyślnie przełącza fazy według trwałych terminów i warunków modułu. Administrator ma kontrolki awaryjne, a podgląd gotowości pokazuje liczbę i listę oczekujących. Pauza i wznowienie nie kasują danych.
- Fazy prezentacji i negocjacji kończą się według terminu. Automatyczna faza decyzji trwa do kompletu decyzji wymaganych przez moduł, także po 00:00. Awaryjne zamknięcie głosowania lub cen wymaga potwierdzenia, uzasadnienia i zapisu zdarzenia. Wybór nagrody Targu wymaga decyzji wszystkich zwycięzców.
- Oficjalny ranking aktualizuje się po rozliczeniu konkurencji. Telefon i TV pokazują go w lobby i finale. W trakcie konkurencji wyświetlają wyniki jej rund i końcową klasyfikację tej gry. Wyniki i kary tajnych akcji pozostają tajne do ujawnienia.
- Nie usuwaj historii uczestnika, który opuszcza turniej. Rozróżnij obecność, rozłączenie i wycofanie. Dołączenie do następnej konkurencji jest osobną decyzją.
- Umożliwiaj kolejne rozegrania tej samej konkurencji. Każde ma własny identyfikator, konfigurację i księgę punktów. Utrzymuj maksymalnie jedną aktywną konkurencję na turniej oraz dostęp do ukończonych podsumowań.
- Środkowy Wyścig ma dokładnie sześć rund. Nie twórz zastępczych decyzji za ludzi po 00:00 i nie zużywaj kart bez zatwierdzenia. Utrzymuj tajne sojusze i decyzje do faz finału. Odliczanie dźwiękowe TV ograniczaj do faz obowiązkowych decyzji.
- Najpierw fundament i Mniejszość jako pionowy przekrój, następnie pozostałe gry. Każda gra musi mieć testy dla 12, 13, 14 i 15 uczestników. Tryb testowy nie może być dostępny dla prawdziwego turnieju.

## Migracje Supabase

- Właściciel zezwala na samodzielne wdrażanie przetestowanych, niedestrukcyjnych migracji wyłącznie do `game25-dev` (`piuiewafydqazztrvtgt`). Polecenia npm wskazują ten projekt przez `--remote=<ref>`.
- Każdą nową zmianę zapisz w kolejnym pliku w `supabase/migrations/`. Po lokalnych testach uruchom `npm run db:status` i `npm run db:plan`. Jeżeli plan zawiera wyłącznie sprawdzone, oczekiwane migracje, wdroż je w tym samym etapie przez `npm run db:push -- --yes`. Po wdrożeniu sprawdź historię, pusty plan i działanie zmienionej funkcji. Przy zmianach automatu sprawdź też Supabase Cron.
- Rozbieżności historii wyjaśnij na podstawie stanu bazy. Używaj `migration repair` dopiero po potwierdzeniu efektów danej migracji. Zachowuj treść zastosowanych migracji i istniejące dane. Reset bazy, zmiany destrukcyjne i wdrożenie poza `game25-dev` wymagają odrębnej zgody właściciela.

## Dokumenty

- `docs/GAME_DESIGN.md`: mechaniki pięciu gier. Bunt na Statku zamyka katalog.
- `docs/TOURNAMENT.md`: cykl turnieju, ranking, uczestnicy i decyzje administratora.
- `docs/ARCHITECTURE.md`: proponowana architektura i bezpieczeństwo.
- `docs/UI_DESIGN.md`: trzy interfejsy i wymagania UX.
- `docs/TEST_SCENARIOS.md`: kryteria akceptacji i symulacje.
- `docs/ROADMAP.md`: etapy implementacji.

Pierwsze zadanie: fundament projektu i szkielet trzech widoków, bez implementacji pięciu gier naraz. Nie wdrażaj wersji produkcyjnej ani nie twórz zasobów w usługach chmurowych bez polecenia właściciela.
