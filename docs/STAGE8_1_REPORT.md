# GAME25 | Raport etapu 8.1

## Zakres zmian

- **Wprowadzenia.** Pięć ekranów TV pokazuje zamówione hasła i po cztery przypomnienia w stylistyce poszczególnych konkurencji. Telefon koncentruje się na decyzjach i informacjach prywatnych.
- **Mniejszość.** Nowe automatyczne instancje mają jedną fazę rozmów i głosowania z konfigurowalnym domyślnym czasem 180 s. Serwer przyjmuje głos od otwarcia rundy do kompletu decyzji, także po 00:00. Ostatni głos człowieka i ujawnienie rozliczają się w jednej transakcji. Runda z ostatnim głosem bota rozlicza się w przebiegu Cron obsługującym ten głos. Ponowienie głosu po utracie odpowiedzi potwierdza istniejący zapis. Zachowano wersję zapisanych instancji oraz osobną zaawansowaną ścieżkę ręcznego sterowania.
- **Targ.** Domyślne negocjacje trwają 300 s, a prezentacja wyniku rundy 25 s. Tajemnice Targu pokazują osobny kafelek dla każdego użycia SEKRETU. Każdy kafelek otwiera rzeczywiste oferty, cenę i zarobki wybranego rynku po ujawnieniu. Przed nagrodą tabela pokazuje zarobki i podstawowe punkty rankingowe. Po jednomyślnej decyzji istniejąca logika przyznaje odbiorcy łącznie 10 pkt. TV prezentuje nagrodę z animacją i sygnałem dźwiękowym, a następnie wyróżnia odbiorcę w ostatecznej tabeli.
- **Bunt na Statku.** Trzy ciekawostki opisują, co mierzą. Analogiczne podpisy Wyścigu definiują liczbę ruchów na dany cel, sumę zmian pozycji i kryterium wydarzenia „Plot twist”.
- **Wielki finał.** Zakończenie turnieju uruchamia wstęp, odsłanianie dalszych miejsc, zajęte miejsca podium, napięcie i ogłoszenie zwycięzców. Jedna grupa może obejmować wszystkich remisujących. Po pokazie zostaje pełna klasyfikacja. Panel może trwale pominąć pokaz. Czas startu i pominięcie pochodzą z bazy, a TV po odświeżeniu oblicza bieżącą scenę. Wznowienie odczytu nie zapisuje punktów. Dźwięki finału wymagają wcześniejszego włączenia audio na TV.

Główne pliki to `src/ui/TournamentFinale.tsx`, `src/domain/finale.ts`, `src/finale.css`, `src/ui/MarketPresentation.tsx`, `src/ui/TournamentGame.tsx`, prezentacje pozostałych gier, `src/ui/TvSound.tsx` i `src/views/AdminRoom.tsx`. Testy etapu rozszerzają `e2e/local-engine.spec.ts`, `e2e/live.spec.ts`, `supabase/automation.test.ts` i `supabase/stage81.test.ts`.

## Wdrożenie i próba live

Migrację `20261203003400_tournament_show.sql` zastosowano w `game25-dev`. Historia zawiera 34 zgodne wersje, a ponowiony `npm.cmd run db:plan` zwrócił pustą listę. Cron miał aktywny harmonogram co 2 s i pięć ostatnich wywołań zakończonych sukcesem. W chwili odczytu od ostatniego przebiegu minęło 1,21 s.

Dwie ukierunkowane próby Playwright live użyły istniejących sesji Auth i osobnych izolowanych pokojów z jednym graczem oraz 13 botami. Potwierdziły domyślne czasy obu gier, otwarte głosowanie zaraz po wprowadzeniu, tajność głosów, ponowienie zapisu oraz wyświetlenie końcowej klasyfikacji po pominięciu finału i odświeżeniu TV. Ekran TV otrzymał odmowę przy próbie pominięcia finału. Ostatnie głosy wysłano 6,91 i 7,79 s przed końcem oraz 0,43 i 0,52 s po końcu zegara. Ujawnienie potwierdził kolejny odczyt w ciągu 186–288 ms od wysłania żądania. Pomiary obejmują zapis i następujący po nim odczyt. Wdrożenie dotyczyło wyłącznie bazy deweloperskiej.

## Weryfikacja lokalna

`npm.cmd run check` zaliczyło lint, 129 testów Vitest i build. Przeszła też oddzielna kontrola typów. Playwright zaliczył 6 testów podstawowych i pełną regresję 20 scenariuszy w Chromium i PGlite. Weryfikacja obejmuje pięć wprowadzeń, pełną rozgrywkę z botami, ujawnienie 15 kafelków w 1280 × 720 i 1920 × 1080, pełne oferty w szczegółach, rozliczenie nagrody, finał po Mniejszości i Targu, remisy, pominięcie i odświeżenie. Kontrolki telefonu sprawdzono przy szerokościach 360, 390 i 430 px.

Pierwsze próby w 720p wykazały nadmiar wysokości przy wyborze nagrody i na planszy 15 SEKRETÓW. Przeniesienie licznika do nagłówka i kompaktowa kompozycja kart pozwoliły ponownie zaliczyć oba scenariusze. Dodatkowa próba z opóźnionym odczytem potwierdziła, że TV czeka na stan finału, zanim pokaże pierwszą scenę.

## Próba ręczna

Uruchom `npm.cmd run dev` i otwórz pokój testowy. Włącz dźwięk z menu głośnika na TV. Rozegraj Targ z jednym SEKRETEM i otwórz jego kartę w **Tajemnicach Targu**. Po rozliczeniu dowolnej gry użyj **Zakończ turniej** i obejrzyj pełną prezentację. W osobnej próbie sprawdź **Pomiń prezentację finału** oraz ponowne otwarcie TV. Do sprawdzenia na miejscu pozostają głośność efektów, czytelność małych podpisów z kanapy i obsługa okna ofert na fizycznym telewizorze.
