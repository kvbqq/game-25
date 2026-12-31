# GAME25 | Gotowość na wydarzenie 15.12.2026

**Rekomendacja — utrzymać zaakceptowaną wersję.** W wykonanych próbach nie wykryto błędu krytycznego. Prowadzący powinien znać dwa ograniczenia panelu opisane niżej. Obowiązuje [instrukcja administratora](ADMIN_EVENT.md) i wcześniejszy [audyt końcowy](FINAL_SAFETY.md).

Publiczne wdrożenie https://game25-peach.vercel.app sprawdzono na Supabase Pro Small z migracją 039. Porównanie SHA-256 lokalnego buildu z publicznymi plikami dało zgodność 52/52. Punktem odniesienia jest wersja `19944f8` z tagiem `game25-final-2026-12-15`. Zmiany dotyczą tylko narzędzi e2e i raportu. Bez zmian aplikacji, migracji, wdrożeń i ponownego tagowania.

## Wyniki

W dwóch izolowanych pokojach wykonano ćwiczenie awaryjne i scenariusz skrajny. Playwright obsługiwał 14 osobnych sesji mobilnego Chromium, panel i TV. Decyzje wykonywano przez kontrolki telefonu. Przygotowanie, część sterowania, kontrolę stanu, próby niedozwolonych operacji i powtórzeń wykonywano też przez API. Obowiązywały skrócone czasy testowe.

| Sprawdzono | Wynik |
|---|---|
| Mniejszość | Wybór koloru, jednomyślność, remis i brak głosu. Odświeżenie przed zapisem wyczyściło szkic, po zapisie zachowało decyzję. Dwuklik wysłał jedno żądanie. Próba zmiany zapisanego głosu nie zmieniła wyniku. |
| Targ | ZMIANA, SEKRET, 70 par cen z wartościami granicznymi i wybór nagrody. Druga zdolność tej samej osoby odrzucona. |
| Dyktator | Nominacje, głosy, odrzucanie kart, prywatne role, zdolności i wskazania finałowe. Sprawdzono atak chroniony i skuteczny oraz odrzucenie niedozwolonej nominacji. |
| Środkowy Wyścig | Sześć rund. Po wznowieniu sprawdzono pozycje z historii pierwszej rundy i wykonano 70 kolejnych ruchów przez UI. W pierwszej rundzie żądanie kontrolne jednego gracza wyprzedziło kliknięcie. |
| Bunt na Statku | Pięć rund, wybory wypraw, załóg, buntu i lojalności. W pierwszej rundzie wszyscy rekruci na jednym statku. Sprawdzono ukrycie decyzji przed wynikiem oraz udziały z historii. |
| Punkty i finał | Rozliczenia pięciu gier i ranking zgodne z niezależnym przeliczeniem. TV pokazał oczekiwanego zwycięzcę, podium i tabelę 14 osób. |
| Utrata połączenia | Podczas pauzy wyłączono sieć wszystkich 14 telefonów na 68 s. Obecność 14 → 0 → 14. Dodane 30 s zachowane, po wznowieniu wszystkie telefony odzyskały aktywne przyciski bez ręcznego odświeżenia. |
| Awaryjna obsługa | Pominięcie fazy, zamknięcie głosowania z brakami i odrzucenie spóźnionego żądania po zmianie fazy (`invalid_phase`). Anulowanie Wyścigu, ponowny start z nowym identyfikatorem, pominięcie pozostałych gier przez wcześniejszy finał i odświeżenie TV w finale z poprawnym rankingiem. |
| Rozmiary telefonu | W próbkach 320×568, 375×667, 390×844 i 430×932 nie odnotowano poziomego przepełnienia ani ucięcia sprawdzanych kontrolek. To kontrola geometrii w emulacji. |

Przebieg był wznawiany w tych samych pokojach. Powodami były m.in. zbyt wczesne kliknięcie po konfiguracji, selektory trafiające w wynik lub oba opisy przycisków oraz równoległa próba powtórzenia ruchu. Skorygowano skrypt. Końcowy odcinek Buntu z finałem zakończył się wynikiem Playwright `1 passed`. Nie był to nieprzerwany przebieg od pierwszej rundy. Lokalne wyniki cząstkowe są w `test-results/event-drill*` i `test-results/event-edge*`.

## Problemy i zalecenia

- **Krytyczne** — nie stwierdzono w sprawdzonym zakresie.
- **Istotne — anulowanie.** Samo kliknięcie „Anuluj konkurencję” otwiera okno. Zamknięcie okna i same spacje nie anulowały gry. Jedna litera i zatwierdzenie wystarczyły bez drugiego potwierdzenia. Przy problemie z siecią użyć „Pauza”. Przed wpisaniem powodu sprawdzić nazwę gry i upewnić się, że celem jest jej przerwanie. Powtórka tworzy nową instancję.
- **Istotne — myląca kontrolka Wyścigu.** Wspólny warunek fazy `voting` w `src/views/EngineAdmin.tsx` wyświetla „Wymuś zamknięcie decyzji” również dla Wyścigu. Serwer odrzucił próbę (`missing_moves`, „Brakuje wymaganych ruchów”), runda pozostała bez zmian. Poczekać na graczy lub użyć pauzy i przywrócić połączenie. Ewentualna przyszła poprawka to ukrycie tej kontrolki dla Wyścigu. Nie dodano decyzji zastępczych.
- **Kosmetyczne** — brak nowych potwierdzonych usterek w próbkach.

## Stabilność i granice pomiaru

W oknie od 12:08:46 czasu polskiego odczytano 1134 wpisy PostgreSQL bez 57014, statement timeout, deadlock i komunikatów „still waiting”. Zapytanie nie zwróciło osobnej grupy PostgREST. Do 12:27:26 automat `game25-automation` miał 556 udanych wykonań i 0 błędów, najdłuższe trwało ok. 106 ms. W zapisanych próbach brak HTTP 429. W ćwiczeniu z odłączeniem klientów odnotowano 13 żądań offline i 4 przerwane, bez trwałej utraty sesji.

| Próbka po grze | Kanały / gniazda | Żądania przeglądarek do Supabase na sekundę | Mediana sterty JS telefonu po odśmiecaniu |
|---|---:|---:|---:|
| Mniejszość | 16 / 16 | 17,1 | 3,6 MiB |
| Targ | 16 / 16 | 14,3 | 4,2 MiB |
| Dyktator | 16 / 16 | 19,8 | 4,6 MiB |
| Wyścig | 16 / 16 | 20,3 | 4,1 MiB |
| Bunt | 16 / 16 | 24,3 | 4,4 MiB |

Liczba kanałów w próbkach była stała. Ruch różnił się między fazami. Po Dyktatorze i po Wyścigu otwarto nowe konteksty. Nie można z tych próbek wykluczyć długotrwałego wzrostu pamięci lub ruchu. Pomiary dotyczą klientów testowych.

## Niesprawdzone w tej sesji

- Godzinny test stabilności i dłuższa bezczynność z wygaszeniem fizycznego telefonu. Zgodnie z ograniczeniem zakresu nie rozpoczęto kolejnego turnieju.
- Utrata internetu dokładnie przy zapisie i utrata odpowiedzi po zapisie, zatwierdzenie po 00:00 w nadal otwartej fazie, powrót części grupy podczas aktywnego zegara.
- Przeniesienie sesji na inny telefon, zamknięcie panelu prowadzącego, zamknięcie i otwarcie nowej karty TV podczas gry i finału. W finale sprawdzono odświeżenie istniejącej karty.
- Wszystkie kombinacje ról, opcji i prywatnych potwierdzeń oraz dwuklik i odświeżenia w każdej grze. Nie powtarzano testów fizycznych urządzeń, audytu bezpieczeństwa, kontroli timerów ani symulacji balansu.
