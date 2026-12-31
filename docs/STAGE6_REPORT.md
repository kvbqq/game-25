# GAME25 | Raport etapu 6

## Zakres zmian

- Dyktator w nowych instancjach używa zasad wersji 4. Agent ma jedną próbę na rundę, także gdy Lekarz blokuje atak. Przy odrzuceniu rządu limit pozostaje wykorzystany. Do poprzedniego celu wrócić nie można. Telefon pokazuje dostępność zdolności. Punkty za trafienie, ochronę i zwycięstwo Demokratów zachowują dotychczasowe wartości.
- Po rozstrzygnięciu finałowego głosowania TV pokazuje rozkład ważnych głosów Demokratów, najwyższy wynik, prawdziwego Dyktatora i uzasadnienie zwycięstwa. Podsumowanie zachowuje ten sam zbiorczy wynik. Serwer odróżnia prawidłowe wskazanie, niewłaściwe wskazanie, remis i brak ważnych głosów.
- TV odlicza w fazach obowiązkowych decyzji, także przy nominacji dostępnej w negocjacjach Dyktatora. Wyniki, ustawy, prezentacje, zwykłe negocjacje i rankingi nie wyzwalają odliczania. Identyfikator fazy, rundy i sekundy chroni przed ponownym odtworzeniem przy aktualizacjach lub korekcie czasu.
- Dowolną konkurencję można rozegrać ponownie. Każde rozegranie ma własny identyfikator, konfigurację, stan i rozliczenie. Ranking sumuje poprzednie rozgrywki, a historia otwiera podsumowanie konkretnej instancji. Panel po utworzeniu lub przełączeniu pokoju wiąże jego kod, TV, stan i akcje z wybranym identyfikatorem.
- Środkowy Wyścig przydziela 12–15 uczestnikom tajnych sojuszników bez par wzajemnych i sześć jednorazowych kart. Gdy komplet uczestników zatwierdzi ruch, serwer dodaje wszystkie przesunięcia w jednej transakcji. Przy braku ruchu po 00:00 decyzje pozostają otwarte. Rozliczenie używa dokładnych średnich punktów z tabel miejsc oraz sumy punktów własnych i sojusznika. Telefon pokazuje tylko własne karty i sojusznika przed finałem. Podsumowanie po sześciu rundach udostępnia pełną historię ruchów, a po ręcznym zamknięciu gra pokazuje przyznane punkty i wraca do lobby automatycznie.
- Boty korzystają z tej samej walidacji kart co ludzie. Wybór strategii i opóźnienie od 1 do 5 s zależą od identyfikatora bota. Cron zapisuje ruch na najbliższym wywołaniu po tym opóźnieniu. Bot podejmuje decyzję na podstawie publicznej stawki, własnych kart i własnego sojusznika. Poza pokojem testowym automat botów nie działa. Opcjonalne wymuszanie tajnego sojusznika odłożono.
- Uwagę o wyglądzie TV Mniejszości zapisano w roadmapie wspólnego redesignu.

## Symulacja Środkowego Wyścigu

Mieszane składy obejmowały 1000 pełnych gier dla 14 uczestników oraz po 300 dla 12, 13 i 15 uczestników. Przypadki grupowego wypychania, uzgodnionego znoszenia ruchów i powszechnego pomagania sojusznikom obejmowały po 150 gier dla 14 osób. Pierwsze ziarno to 25, kolejne rosną o 149. Model używa tych samych typów kart, tabel punktów i heurystyk co boty serwerowe. Weryfikacja rzeczywistego SQL odbyła się oddzielnie. Wyniki pierwszych miejsc obejmują także współdzielone wygrane.

| Strategia przy 14 osobach | Średnie własne | Średnie z sojusznika | Średnia suma | Pierwsze miejsce | Średni ranking |
| --- | ---: | ---: | ---: | ---: | ---: |
| Losowa | 2,50 | 4,12 | 6,62 | 6,56% | 3,95 |
| Własna pozycja | 4,52 | 3,96 | 8,48 | 13,07% | 5,34 |
| Pomoc sojusznikowi | 4,38 | 3,99 | 8,37 | 12,94% | 5,31 |
| Sabotaż | 4,40 | 3,92 | 8,32 | 11,88% | 5,24 |
| Oszczędzanie kart | 3,67 | 4,02 | 7,69 | 9,30% | 4,78 |
| Wspólny interes | 4,54 | 3,99 | 8,53 | 11,83% | 5,37 |

| Skład lub scenariusz | Remisy na 1. miejscu | Średnia liczba remisujących | Średni rozrzut toru |
| --- | ---: | ---: | ---: |
| 12, skład mieszany | 37,3% | 6,50 | 7,39 |
| 13, skład mieszany | 32,0% | 6,65 | 7,99 |
| 14, skład mieszany | 34,6% | 7,61 | 8,01 |
| 15, skład mieszany | 37,0% | 8,41 | 8,57 |
| 14, pomoc w cyklach sojuszy | 38,7% | 8,15 | 6,34 |
| 14, skoordynowane wypychanie | 48,0% | 8,46 | 76,27 |
| 14, skoordynowane znoszenie ruchów | 100% | 14,00 | 0,00 |

W mieszanej próbie 14-osobowej do kolejnych przedziałów rankingu `[0,1)`, `[1,2)` do `[9,10)` oraz dokładnie 10 trafiło odpowiednio 1816, 1355, 998, 1613, 976, 1455, 1553, 1055, 1408, 1117 i 654 wyników. Gdy wszyscy kończą na tym samym polu, każdy otrzymuje 4 pkt za własną pozycję i 4 pkt za sojusznika, a ranking przyznaje każdemu 5 pkt. Ustawienie wszystkich graczy na różnych polach zweryfikowano deterministycznie dla każdej tabeli punktowej.

Pomoc sojusznikowi wygrywała prawie tak często jak samodzielna gra. Strategia wspólnego interesu miała najwyższy średni wynik, a gra pod własną pozycję najczęściej kończyła na pierwszym miejscu. Punkty sojusznika stanowią około połowy sumy w strategiach ukierunkowanych. W tym modelu gracze nie reagują na negocjacje ani deklaracje innych osób, dlatego wyniki nie rozstrzygają skuteczności koalicji ludzi.

Przy kartach o sile 3 w ostatniej rundzie średni ranking wyniósł 4,64, a przy sile 1 wyniósł 5,75. W ostatniej rundzie 91,7% kart było kartami własnego ruchu. Powstrzymywanie się od użycia silnych kart samo w sobie nie dawało przewagi. Różnice mieszają efekt rodzaju karty, wcześniejszych decyzji i strategii. W próbie skoordynowanego wypychania 13 osób mogło skierować ruch na jedną osobę, z przesunięciem aż o 36 pól w rundzie. Własna karta ma siłę najwyżej 3, więc pojedynczy gracz ma niewielką możliwość odpowiedzi, szczególnie w ostatniej rundzie. Jeśli potwierdzi się to w grze na żywo, warto osobno zasymulować stopniowe osłabianie kolejnych współkierunkowych ruchów na ten sam cel. Zmniejszyłoby to wpływ grupy kosztem prostej reguły sumowania. Nie wymaga to zmiany obecnych zasad.

## Porównanie Agenta Specjalnego

Po 1000 prób dla każdej wersji ograniczenia i każdego wariantu Detektywa, zawsze przy 14 uczestnikach, z ziarnem 25, profilem standardowym i pozostałymi zasadami rund 5.2. Model obu wersji stosuje tę samą strategię zwiększania aktywności Agenta po piątej rundzie. Stary wariant dopuszcza kilka wybranych ataków, nowy bierze najwyżej jeden. Porównanie stresuje granicę mechaniki i zachowuje dotychczasową punktację.

| Wariant | Ataki na grę | Surowe punkty Agenta | Punkty rankingowe | Samodzielna wygrana | Wspólna wygrana | Demokraci / Faszyści |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| A, stary | 4,623 | 1,444 | 5,01 | 14,1% | 12,0% | 41,6% / 58,4% |
| A, nowy | 4,198 | 1,405 | 4,92 | 14,6% | 12,1% | 41,6% / 58,4% |
| B, stary | 4,623 | 1,441 | 5,02 | 14,1% | 12,0% | 41,3% / 58,7% |
| B, nowy | 4,198 | 1,402 | 4,92 | 14,6% | 12,1% | 41,3% / 58,7% |

W domyślnym wariancie B średnie surowe punkty Demokratów, Lekarza i Detektywa wyniosły 1,239 w obu próbach. Ich ranking zmienił się z 4,68 na 4,71. Zwykli Faszyści, Politycy i Dyktator zachowali średnią 2,348, a ich ranking zmienił się z 5,73 na 5,72. Szaleniec zmienił średnią z 1,300 na 1,255, a ranking z 4,66 na 4,54. W wariancie A zmiany miały podobną wielkość. Model nie wykazał przesunięcia odsetka zwycięstw frakcji. Odczyt dotyczy strategii symulatora.

## Weryfikacja na game25-dev

| Scenariusz | Wynik |
| --- | --- |
| 14 niezależnych sesji Auth | Sześć rund i 84 zapisane ruchy. Mniejszość nr 1, Środkowy Wyścig nr 1 i Mniejszość nr 2 we wspólnej historii. Punktacja dodana do wcześniejszego wyniku, wcześniejszy identyfikator zachowany. |
| Jeden uczestnik i 13 botów | Sześć rund i 84 ruchy. Boty zatwierdziły wszystkie wymagane decyzje, klasyfikacja przeszła do lobby. |
| Przeglądarka i automat | W obu próbach pierwszy ruch zapisano z telefonu. Telefon i TV odświeżono, a administrator zamknął kartę po starcie i wrócił w podsumowaniu. Realtime dostarczył odpowiednio 256 i 80 komunikatów obserwowanych na TV. |
| Agent Specjalny | Jedno z dwóch równoczesnych żądań w tej samej rundzie zostało przyjęte, drugie zwróciło `ability_used`. W całej próbie zapisano pięć ataków w różnych rundach. Surowe punkty za ataki wyniosły 1, bonus Demokratów wyniósł 1, a wynik 2 zgadzał się z klasyfikacją. |
| Prywatność tabel wyścigu | W zdalnym katalogu obie tabele miały włączone RLS, bez prawa SELECT dla `anon` i `authenticated` i bez publikacji w `supabase_realtime`. Przed finałem TV widział skład, pozycje i gotowość, a telefon własnego sojusznika. |

Od początku pętli rund do zakończenia sekwencji testowej upłynęło 92,2 s i 95,4 s. Pierwsza wartość zawiera także drugą Mniejszość, obie zawierają sprawdzenia przeglądarki i powrót do lobby. Są to czasy scenariuszy ze skróconymi fazami. Playwright zgłosił 2 zaliczone próby wyścigu w 3,8 min i jedną dodatkową próbę Agenta w 2,4 min. W obu uruchomieniach użyto ponownie 16 sesji gości i utworzono 0 nowych. W pierwszym podejściu lista testowa błędnie zawierała ID wycofanych botów. Serwer odrzucił taki cel. Po zmianie testu na listę aktywnej instancji ponownie wykonano obie próby.

Wdrożono migracje `20261203002900`, `20261203003000` i `20261203003100`. `db:status` pokazało zgodnych 31 wersji, a kolejne `db:plan` zwróciło pustą listę i `upToDate: true`. W czasie bezpośrednio przed i po wdrożeniu dziewięć zakończonych instancji miało identyczne 126 pozycji księgi i skrót `8edb465725139ded56ce04749e6785c8`. `game25-automation` był aktywny z harmonogramem co 2 s, a pięć ostatnich wywołań miało status `succeeded`.

## Sprawdzenia lokalne

| Narzędzie | Wynik |
| --- | --- |
| ESLint, TypeScript i Vite | `npm.cmd run check` i `npm.cmd run typecheck` przeszły. |
| Vitest z PostgreSQL w PGlite | 108 testów zaliczonych. Pokrycie obejmuje punktację wszystkich składów, prywatne tabele i projekcje, odnowienie Agenta, rozstrzygnięcia finałowego głosowania, powtórki wszystkich gier, odzyskanie sesji i jednorazowe rozliczenie. |
| Playwright bez konfiguracji Supabase | 6 testów zaliczonych, w tym odczyt wygenerowanego QR. |
| Playwright z PGlite | 15 różnych scenariuszy zaliczonych w dwóch przebiegach, w tym 12 regresji i 3 próby etapu 6. Sprawdzono cztery finałowe rozstrzygnięcia TV Dyktatora, zmianę pokoju wraz z kodem, QR i stanem rejestracji, 90 ruchów w historii telefonu po powrocie do lobby oraz brak przewijania planszy i klasyfikacji przy 15 graczach. TV sprawdzono przy 1280 × 720, 1920 × 1080 i 1160 × 650, telefon przy szerokościach 360, 390 i 430 px. |

W pierwszym przebiegu pomiaru TV 15 wierszy finału nie mieściło się przy długich nazwach. Rozdzielono szerokości kolumn liczbowych i nazw oraz skrócono nagłówek przy licznych współzwycięzcach. Tabela nadal wyróżnia wszystkich zwycięzców. Przeliczenia używają wartości dokładnych, dlatego dodanie dwóch wyświetlanych składników zaokrąglonych do 0,1 pkt może różnić się od wyświetlanej sumy o 0,1 pkt. Scenariusz QR przeszedł po uwzględnieniu kliknięcia **Połącz ekran**, którego wymaga widok TV. [Zrzut finału TV](../test-results/stage-6-targeted/local-engine-etap-6-pokazu-2262b--i-finał-Środkowego-Wyścigu/04-podsumowanie-1160.png) · [Zrzut telefonu](../test-results/stage-6-targeted/local-engine-etap-6-pokazu-2262b--i-finał-Środkowego-Wyścigu/02-ruch-360.png) · [Dane symulacji](../test-results/stage-6/race-balance.json)

Najważniejsze pliki to migracje 029–031, `src/views/RaceControls.tsx`, `src/ui/RacePresentation.tsx` i `src/domain/race.ts`, wspólna historia w `src/ui/GameHistoryMenu.tsx`, wybór pokoju w `src/views/AdminView.tsx`, finał Dyktatora i reguły dźwięku w `src/ui/` oraz `src/domain/sound.ts`. Weryfikacja obejmuje `supabase/race.test.ts`, testy regresji pozostałych gier i `e2e/`. Opis zmian jest też w README, AGENTS i dokumentach wymagań.

## Ręczna próba i ograniczenia

Uruchom `npm.cmd run dev`. W `/admin` utwórz pokój testowy, w osobnej sesji `/play` dołącz po kodzie, a w drugim oknie otwórz `/display` z linku administratora. Uzupełnij skład do 14 osób. Wybierz **Środkowy Wyścig** i opcjonalnie **Ustaw szybki test**. W każdej rundzie zatwierdź jedną kartę, sprawdź ruchy na TV, a po sześciu rundach otwórz **Historię ruchów**. Zakończ podsumowanie z panelu i rozpocznij ponownie wybraną konkurencję. Pełne wcześniejsze wyniki otworzysz w **Historii konkurencji** w panelu i na telefonie. [Instrukcja uruchomienia](../README.md#środkowy-wyścig-z-13-botami)

Do próby na docelowych urządzeniach pozostają odbiór dźwięku fizycznego TV, czytelność z odległości kilku metrów, skan QR po rzeczywistym Wi‑Fi oraz wygoda wyboru kart i powrót z zablokowanego ekranu na telefonach Android i iOS. Weryfikacja live objęła zdalną bazę, Auth i Realtime oraz Chromium sterowane z jednego komputera.
