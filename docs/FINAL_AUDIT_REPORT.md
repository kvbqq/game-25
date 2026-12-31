# GAME25 | Audyt przed wydarzeniem

Stan na 14 grudnia 2026 r., godz. 18:16 czasu warszawskiego. Na prośbę właściciela zatrzymano wykonawcę testów. Symulacje i wyniki lokalne są gotowe. Jeden z trzech pełnych turniejów live zaliczono. Próby z rzeczywistym Supabase używały lokalnego frontendu i izolowanych pokojów. Projekt nie jest jeszcze połączony z Vercel.

## Metoda symulacji

| Zestaw | Liczba turniejów | Zakres |
| --- | ---: | --- |
| Bazowe | 12 000 | 6000 bez trwałych sojuszy i 6000 z sojuszami. Każdy obejmuje 14 osób i komplet pięciu konkurencji. |
| Pełne warianty | 12 000 | Bez dodatkowej nagrody Targu albo z losową kolejką Liderów Dyktatora. Po 3000 na wariant dla każdego modelu relacji. |
| Warianty czterech gier | 30 000 | Pominięcie jednej konkurencji. Po 3000 dla każdego modelu relacji i każdej pominiętej gry. |

Mniejszość, Targ, Dyktator, Środkowy Wyścig i Bunt na Statku występują w tej kolejności. Uczestnicy zachowują tożsamość, profil, ranking i pamięć przewidzianą w danym wariancie. Przydział zawiera po dwie osoby każdego z siedmiu profili. Strumień losowy każdej gry pochodzi z ziarna turnieju. Porównania par używają tych samych ziaren i rozkładów przydziałów. Bazowe ziarna to 20261219–20267218, a porównania wariantów korzystają z 20261219–20264218.

Wariant bez trwałych sojuszy dopuszcza umowy na bieżącą decyzję. Wariant z sojuszami zaczyna od grup liczących maksymalnie trzy osoby. Zaufanie może rosnąć albo maleć po ujawnieniu wyniku i zmienia wybór partnerów w późniejszych grach. Finalny model Mniejszości aktualizuje pamięć o konkretnych głosach po zakończeniu gry, zgodnie z domyślną jawnością. Dyktator ujawnia tożsamość sprawcy skazania na potrzeby modelu zaufania po podsumowaniu. Część strategii próbuje spychać bieżącego lidera lub wspierać osoby od jedenastego miejsca w dół.

Targ pamięta jawne ceny, pozwala raz użyć ZMIANY albo SEKRETU i rozstrzyga dodatkową nagrodę według jednomyślności zwycięzców. Dyktator używa rankingu sprzed gry, losowej talii i ról, głosowania bez członków rządu, losowej ustawy po dwóch odrzuceniach, skazań, ochrony, śledztwa i ataków Agenta. Wyścig rozlicza sześć ruchów na uczestnika i dolicza wynik tajnego sojusznika. Bunt rozdziela 15 miejsc kapitańskich, modeluje rekrutację, limit dwóch kart, umowy i rozliczenie przewagi liczebnej.

Niezależne funkcje liczą wyniki w całkowitych jednostkach takich jak w bazie. Sprawdzono je na bieżących funkcjach SQL na kompletnej rozgrywce z 70 rekordami księgi oraz na 680 rozkładach głosów od 0 do 14 ważnych głosów, wszystkich 105 przedziałach remisowych dla 14 miejsc i legalnych proporcjach buntowników. Reguły wyboru decyzji są założeniami modelu. Rozmowy reprezentują deklaracje i współczynniki zaufania. Przykładowo model ustala działania ról Dyktatora przed nominacją, a timing kolizji realnego procesu sprawdzają testy SQL. Symulacja nie przewiduje zachowań konkretnych ludzi. Przedziały obok średnich mierzą błąd Monte Carlo w tym modelu.

Odtworzenie wyników: `node scripts/audit/report.ts 20261219 6000 3000`.

[Dane, statystyki per gra i sumy kontrolne](audit/balans.json) · [Rozkład punktów](audit/punkty.svg) · [Lider po każdej grze](audit/liderzy.svg) · [Profile strategiczne](audit/profile.svg).

## Balans całego turnieju

| Miara | Bez trwałych sojuszy | Z sojuszami |
| --- | ---: | ---: |
| Średnia i mediana punktów uczestnika | 25,34 / 25,38 | 25,29 / 25,38 |
| Zakres między 5. i 95. percentylem | 15,00–35,77 | 15,38–35,38 |
| Średnia przewaga pierwszego nad drugim miejscem | 2,97 pkt | 2,97 pkt |
| 95% przedział dla średniej przewagi | 2,91–3,04 pkt | 2,91–3,04 pkt |
| Remis na pierwszym miejscu | 5,32% | 4,92% |
| Średnia liczba zmian składu grupy liderów po pierwszej grze | 2,46 | 2,48 |
| Średnia liczba zmian na całkowicie innego lidera lub grupę | 2,04 | 2,12 |
| Zwycięzca matematycznie pewny przed Buntem | 0,88% | 1,07% |
| Lider przed Buntem może najwyżej podzielić zwycięstwo | 1,15% | 1,30% |
| Zmiana składu grupy zwycięzców po Buncie | 53,80% | 52,52% |

Ścisła blokada oznacza przewagę ponad 10 pkt nad drugim miejscem. Przy dokładnie 10 pkt pozostaje możliwość remisu. Wynik Buntu mógł zmienić obsadę pierwszego miejsca w 98,93–99,12% prób przy tej granicy punktowej. Modelowane decyzje zmieniały ją w około połowie prób.

| Po konkurencji | Samotny lider wygrywa, bez / z sojuszami | Osoba z grupy ostatnich wygrywa, bez / z sojuszami | Zmiana grupy liderów względem poprzedniej gry, bez / z sojuszami | Korelacja punktów gry z końcowym wynikiem, bez / z sojuszami |
| --- | ---: | ---: | ---: | ---: |
| Mniejszość | 19,95 / 15,71% | 3,90 / 4,26% | — | 0,397 / 0,328 |
| Targ | 26,01 / 30,08% | 0,26 / 0,23% | 78,02 / 85,33% | 0,482 / 0,415 |
| Dyktator | 35,39 / 38,66% | 0,00 / 0,00% | 54,47 / 53,07% | 0,423 / 0,438 |
| Środkowy Wyścig | 52,22 / 53,29% | 0,00 / 0,00% | 59,40 / 57,07% | 0,461 / 0,481 |
| Bunt na Statku | 100,00 / 100,00% | 0,00 / 0,00% | 53,80 / 52,52% | 0,370 / 0,421 |

Prawdopodobieństwo dla lidera jest warunkowe wobec jednego uczestnika na pierwszym miejscu. Prawdopodobieństwo dla ostatniego dotyczy jednej osoby z grupy zajmującej ostatnie miejsce i dopuszcza współzwycięstwo. Po Mniejszości w 32,07% i 36,00% turniejów co najmniej jeden przyszły zwycięzca należał do grupy ostatnich. Po Targu było to 0,87% i 0,53%. Korelacja obejmuje punkty danej gry jako składową końcowego wyniku i sama nie mierzy skutku pominięcia gry.

## Pominięcie gry i oddziaływanie między konkurencjami

| Pominięta gra | Zmiana grupy zwycięzców po ponownym rozegraniu, bez / z sojuszami | Zmiana po samym odjęciu punktów gry, bez / z sojuszami | Średnie przesunięcie miejsca uczestnika, bez / z sojuszami |
| --- | ---: | ---: | ---: |
| Mniejszość | 82,27 / 87,50% | 41,77 / 42,23% | 3,62 / 4,09 |
| Targ | 82,57 / 86,60% | 46,63 / 50,90% | 3,81 / 4,01 |
| Dyktator | 74,37 / 78,10% | 42,87 / 41,80% | 3,05 / 3,36 |
| Środkowy Wyścig | 67,60 / 64,93% | 51,07 / 49,50% | 2,57 / 2,57 |
| Bunt na Statku | 53,80 / 52,20% | 53,80 / 52,20% | 1,83 / 1,88 |

Wcześniejsza gra wpływa na dalsze decyzje, kolejkę Liderów i celowanie w ranking. To powoduje większą różnicę w modelu reagującym niż przy samym odjęciu punktów. Bunt zamyka turniej, więc obie metody dają ten sam wynik dla tej samej próby. Średnia przewaga w wariantach czterech gier wyniosła 2,55–2,79 pkt. Zestaw pięciu gier utrzymuje rywalizację o pierwsze miejsce do finału nawet wtedy, gdy powrót z dołu tabeli staje się mało prawdopodobny.

## Przydziały, nagroda i kolejka Liderów

- **Owoce.** Startowe pary z łączną obsadą 9 zamiast 10 sprzedawców dały średnio 5,36 zamiast 5,32 pkt Targu bez sojuszy oraz 5,37 zamiast 5,17 pkt z sojuszami. Rozbicie na 15 możliwych par jest w JSON. Rozkład przydziałów nie pokazuje jednej dużej premii za samą obsadę. ZMIANA i ceny różnicują wyniki później.
- **Role.** Średnia punktacja Dyktatora dla frakcji faszystowskiej wyniosła 6,66–6,83 pkt rankingowych, dla ról demokratycznych 4,34–4,41, a dla Agenta 3,28–3,52. Wylosowany Dyktator wygrywał turniej z ważeniem remisów w 11,07–12,19% prób. Dla Detektywa to 5,03–5,31%. To największa widoczna różnica między losowanymi atrybutami. Wymaga interpretacji razem z modelem kart, głosowania i negocjacji.
- **Sojusznicy Wyścigu.** Sojusznik z miejsc 1–4, 5–10 lub 11–14 sprzed Wyścigu dawał średnio około 4,89–5,06 pkt tej gry. Sam uprzedni ranking sojusznika był słabym wskaźnikiem. Faktyczny wynik sojusznika z toru ma znaczenie w każdej próbie, bo reguły dodają go do wyniku własnego.
- **Kapitanowie.** Osoba z dwiema funkcjami kapitana uzyskała średnio 4,14–4,33 pkt w Buncie wobec 5,05–5,07 dla jednej funkcji. W tym modelu rola kapitana nie daje premii. Model dawał około 8,06–8,14 niewypływającego statku na 15, więc ta różnica szczególnie zależy od założeń o rekrutacji i rozmowach.
- **Nagroda Targu.** Wystąpiła w 83,70–84,22% prób. Odbiorca zyskiwał średnio 5,72 lub 4,79 pkt względem podstawy. Odjęcie tylko tej premii zmieniało grupę zwycięzców w 7,92% lub 10,05% prób. Wariant bez nagrody, z ponownym rozegraniem dalszych konkurencji, zmieniał grupę zwycięzców w 46,23% lub 56,17% sparowanych prób. To wypadkowa nagrody i reakcji symulatora, w tym kolejki Liderów i zachowań wobec osób z góry tabeli.
- **Kolejka Liderów.** Pierwszy w kolejce zaczynał ze średnio 17,51 lub 16,80 pkt. Z samego Dyktatora otrzymywał 5,23 lub 5,29 pkt wobec średniej 5,00. Jego końcowa wygrana wyniosła 24,56% lub 27,95%, w dużej mierze dzięki wcześniejszemu wynikowi. Zmiana na kolejkę losową zmieniała grupę zwycięzców w 51,97% lub 73,50% sparowanych prób. Różnica dotyczy całego scenariusza, łącznie z dalszymi nominacjami, ustawami i decyzjami pozostałych graczy.

## Strategie i rekomendacja balansowa

| Profil | Średnie końcowe pkt, bez / z sojuszami | Wygrana uczestnika z ważeniem remisu, bez / z sojuszami |
| --- | ---: | ---: |
| Analityczny | 23,35 / 23,85 | 3,17 / 4,63% |
| Współpracujący | 21,70 / 26,32 | 1,59 / 9,13% |
| Oportunista | 27,07 / 25,83 | 10,02 / 7,84% |
| Ryzykant | 27,09 / 24,43 | 9,04 / 5,00% |
| Ostrożny | 22,54 / 23,91 | 2,12 / 4,76% |
| Nieprzewidywalny | 28,90 / 26,89 | 14,96 / 10,94% |
| Rankingowy | 26,75 / 25,77 | 9,12 / 7,70% |

Nieprzewidywalny profil korzystał z nieskoordynowanego zgadywania koloru w uproszczonej Mniejszości. Współpraca zyskiwała przy stałych relacjach, a ryzyko traciło w rozgrywce z sojuszami. Wysoka skuteczność jednego profilu przy tych parametrach nie dowodzi strategii dominującej. Model nie wyczerpuje kombinacji umów i jednostronnych odstępstw.

Targ pozwala legalnie zaniżyć cenę i obniżyć zarobki całego rynku, łącznie z własnymi. Wszystkie ceny zero dają wszystkim po 10 pkt Targu na mocy reguły równego pierwszego miejsca. Celowanie wieloma kartami w jedną osobę w Wyścigu zmienia pozycję tego uczestnika i oddziałuje na pozycje względne. W Buncie rekrutacja do jednej wyprawy może wygasić dwie inne. To przewidziane zachowania strategiczne.

Rekomendacja balansowa przed wydarzeniem to zachowanie pięciu gier i obecnej kolejności. Ominięcie którejkolwiek zmienia zwycięzcę w dużej części prób. Po wydarzeniu warto porównać liczbę wypłynięć z modelem, sprawdzić, czy nagroda Targu była przyznawana tak często, oraz zestawić wyniki frakcji Dyktatora z rzeczywistymi głosowaniami.

## Odporność i uprawnienia

- **Izolowana awaria API.** Lokalny Chromium otrzymywał HTTP 503 w każdym z trzech widoków. W PGlite wstrzymano wykonywanie pracownika, przesunięto termin negocjacji Targu o 31 sekund w przeszłość, po czym uruchomiono pracownika. Serwer zapauzował tę samą rundę. Po otwarciu API i wznowieniu pozostało 12 uprawnionych osób. Ceny i klasyfikację rozliczono raz, a księga zawierała 12 wpisów.
- **Awaria w czasie ujawnienia lub zapisu księgi.** Testy lokalne odtwarzają błąd transakcji przy obu operacjach. Zatwierdzone decyzje przetrwały, księga pozostała pusta do poprawnego przebiegu, a ponowienie zapisało wynik raz. Diagnostyka administratora ujawniła kod SQLSTATE bez treści błędu; uczestnik nie mógł odczytać diagnostyki.
- **Role i jawność danych.** Na `game25-dev` rola `authenticated` nie ma bezpośrednio odczytu ani zapisu pięciu sprawdzonych tabel decyzji ani księgi. Tabela `game25_updates` ma odczyt pod RLS i brak prawa zapisu dla tych sesji. Sprawdzono ACL bez pobierania prywatnych decyzji. Testy PGlite sprawdzają uprawnienia do RPC i zakresy projekcji gracza, operatora i TV, brak dostępu z innego pokoju i zachowanie po unieważnieniu sesji.
- **Zwykłe granice akcji.** Zestaw regresji pokrywa nieprawidłowe ceny, cudze funkcje rządowe, ponowienie oraz zmianę zapisanej decyzji, limit zdolności Targu i Agenta, zużycie kart Wyścigu i Buntu oraz weryfikację stale aktualnej sesji po odzyskaniu dostępu.
- **Ochrona konfiguracji.** `.env.local` jest ignorowany przez Git. W końcowych plikach JS i HTML nie znaleziono klucza z prefiksem Supabase `sb_secret_`. Odczyt historii bazy wykazał 35 zgodnych pozycji do `20261203003500`. Odczyt Cron wykazał aktywny harmonogram co 2 s i poprawny ostatni przebieg. Współdzielony harmonogram nie był zmieniany podczas testów awarii.

## Limity i plan odbioru hostingu

Lokalny artefakt po kompilacji ma 52 pliki, łącznie 4 017 481 bajtów, w tym 3 231 433 bajty audio dla TV. Te wielkości opisują pliki w `dist/`. Transfer użytkownika zależy także od cache, włączonego audio i liczby odświeżeń. Brak podłączenia do Vercel oznacza brak pomiaru transferu, żądań krawędziowych oraz dostępnego limitu konta. [Dokumentacja Usage w Vercel](https://vercel.com/docs/pricing/manage-and-optimize-usage)

Do odbioru publicznego potrzebny jest testowy adres HTTPS z prawidłowym działaniem głębokich tras `/admin`, `/play` i `/display` po odświeżeniu. Rozgrywka ma korzystać z `game25-dev` podczas testu. Liczniki konta trzeba porównać przed i po próbie, również dla transferu audio. W razie wyboru LAN zamiast publicznego hostingu trzeba sprawdzić QR, dostęp urządzeń do hosta i internet do Supabase z sieci wydarzenia.

Limity Realtime należy porównać z planem projektu i aktualnymi ustawieniami. Dokumentacja wskazuje dla Free 200 równoczesnych połączeń i 100 wiadomości na sekundę. Odczyty z klienta pokazują odebrane zdarzenia i wybrane odpowiedzi HTTP, a nie miesięczny rachunek organizacji ani wszystkie zdarzenia liczone przez usługę. [Limity Realtime](https://supabase.com/docs/guides/realtime/limits) · [Raporty Realtime](https://supabase.com/docs/guides/realtime/reports) · [Limity Supabase Auth](https://supabase.com/docs/guides/auth/rate-limits)

## Pierwsze próby na game25-dev i poprawka Realtime

Pierwsze próby używały 14 otwartych kontrolerów oraz kart administratora i TV. Wystąpiły przekroczenia czasu odpowiedzi RPC. Dwa wcześniejsze rozliczenia w zwykłej próbie pozostały zaksięgowane. Następne przebiegi ograniczyły liczbę otwartych kart do czterech i użyły 12 pozostałych uczestników przez niezależne sesje Auth i lekkie subskrypcje Realtime. Pełne rozliczenie Mniejszości i Targu porównano z niezależnym przeliczeniem w zwykłej próbie. W próbie awaryjnej potwierdzono ponowienie zapisu po utraconej odpowiedzi, oczekiwanie po 00:00 i przeniesienie uczestnika z unieważnieniem poprzedniej sesji. W próbie skrajnej zaliczono uprawnienia uczestnika, odmowę zmiany głosu i zamknięcie rundy z brakującym głosem oraz uzasadnieniem.

Kod klienta zakładał osobne subskrypcje tej samej rewizji na potrzeby poczekalni i silnika. Obie projekcje używają teraz jednego kanału na dany pokój i klienta, a seria powiadomień scala się w oknie 180 ms. Test jednostkowy sprawdza jeden kanał dla dwóch odczytów, scalenie 25 powiadomień oraz zatrzymanie powiadomień po zmianie pokoju. W porównywanych częściowych przebiegach zwykłych największa liczba odebranych ramek Realtime w czterech przeglądarkach wyniosła 120 na sekundę przed poprawką i 60 po niej. Brak odpowiedzi HTTP 429 w tych próbach nie przesądza o przyczynie przerw transportowych. Zmieniono klienta i testy. Historia migracji pozostała zgodna.

Część nieudanych przebiegów czekała na krótki ekran, który serwer zdążył już przełączyć. Sterownik weryfikuje teraz utrwalone wyniki rund, historię ukończonej gry i wynik rządu zapisany w publicznej historii Dyktatora. Wyniki ukończonych prób są podane oddzielnie od prób częściowych.

## Pełne turnieje na game25-dev

| Przebieg | Wynik | Mniejszość / Targ / Dyktator / Wyścig / Bunt | Czas |
| --- | --- | --- | ---: |
| Zwykły | Zaliczony | 5 / 5 / 7 / 6 / 5 rund | 7 min 8 s |
| Awaryjny | Zatrzymany na prośbę właściciela po zaliczeniu Mniejszości i Targu | 5 / 5 / Dyktator, negocjacje w rundzie 4 / — / — | — |
| Skrajny | Wcześniejsza próba częściowa zakończyła się błędem transportu w Targu. Ponowienie zatrzymano przed startem. | 5 / część Targu / — / — / — | — |

W zwykłej próbie wszystkie wyniki, miejsca i punkty w każdej grze oraz narastający ranking 14 uczestników były zgodne z niezależnym przeliczeniem. Przeglądarka przeszła do końcowej klasyfikacji po finale. Cztery widoki i 12 lekkich obserwatorów odebrały odpowiednio 2265 i 6780 ramek Realtime. Szczyt czterech widoków wyniósł 60 ramek w jednej sekundzie. Widziano 1885 żądań Supabase z przeglądarek i 1181 wywołań mierzonych przez sterownik. W przeglądarkach nie było odpowiedzi HTTP 429. [Pomiary i punkty zwykłego turnieju](audit/live-zwykly.json)

W pierwszej próbie awaryjnej zatrzymanej na Targu PostgreSQL odpowiedział kodem `57014` przy zapisie cen. W próbie skrajnej w tym samym obszarze przekroczono czas odpowiedzi HTTP. Odczyt konfiguracji potwierdził `statement_timeout=8s` dla `authenticated` i `authenticator`, a dla `authenticator` także `lock_timeout=8s`. Kod potwierdza anulowanie zapytania. Stan zebrany po błędzie nie wskazuje jego konkretnego źródła. Sterownik może porównać stan z serwerem i ponowić identyczną ofertę, jeśli właściwa runda nadal oczekuje na decyzję. [Kody PostgreSQL](https://www.postgresql.org/docs/14/errcodes-appendix.html) · [Limity czasu zapytań i blokad](https://www.postgresql.org/docs/current/runtime-config-client.html)

W powtórzeniach awarii i zachowań skrajnych pozostało 14 sesji Auth. Dodatkowe 12 lekkich subskrypcji mierzy pełny skład w Mniejszości i kończy nasłuch przed Targiem. Dwa telefony Chromium, administrator i TV wykonują odpowiednie do danej próby czynności na froncie. Zapisy testowe przechodzą w porcjach do trzech równoczesnych żądań. Jeden wcześniejszy, przerwany pokój testowy zakończono przez API administratora. Zachował oba rozliczenia i 14 osób w rankingu.

Ostatni odczyt po zatrzymaniu wykonawcy wykazał 28 wpisów w księdze aktywnego pokoju awaryjnego, po 14 za Mniejszość i Targ. Pokój zachowano z rozliczeniami. Dyktator oczekiwał w negocjacjach czwartej rundy. Polecenia zatrzymania dotyczyły wyłącznie wykonawcy testów. Supabase Cron działa według wspólnego harmonogramu.

## Sprawdzenia lokalne

| Zestaw | Wynik |
| --- | --- |
| `npm.cmd run check` i `npm.cmd run typecheck` | Lint, 135 testów Vitest, build Vite i kontrola typów zaliczone. |
| Playwright, `GAME25_LOCAL_ENGINE_E2E=1` | Pełna lokalna seria 22 scenariuszy zaliczona. |
| Ponowna próba po scaleniu subskrypcji Realtime | 3 scenariusze Chromium zaliczone. Sprawdzono odzyskanie stanu, izolowaną awarię 503 i TV z pełną sekwencją finału. |
| Weryfikacja niezależnej punktacji | Komplet pięciu gier na aktualnych funkcjach SQL PGlite i dokładnie 70 wpisów w księdze. |

Zmiany aplikacji są w `src/data/lobby-hooks.ts` i `src/data/room-updates.ts`. Weryfikacja i symulator to `src/data/room-updates.test.ts`, `supabase/final-audit.test.ts`, `e2e/audit-live.ts`, `e2e/audit-live.spec.ts`, rozszerzenia wspólnych testów i `scripts/audit/`.

## Ocena gotowości i plan powrotu

**Zwykły turniej na game25-dev jest potwierdzony w warunkach próby. Pełny odbiór przed wydarzeniem pozostaje otwarty.** Dotychczasowe wyniki nie uzasadniają zmiany punktacji ani kolejności gier.

| Istotność | Stan |
| --- | --- |
| Krytyczne | W sprawdzonych rozliczeniach i scenariuszach uprawnień nie stwierdzono utraty punktów, ponownego naliczenia ani dostępu do objętych próbą prywatnych danych. Pokrycie pełnych przebiegów awaryjnego i skrajnego pozostaje niekompletne. |
| Istotne | Anulowanie zapisu Targu i okresowe przekroczenia czasu odpowiedzi API. Poprawiono powielone subskrypcje Realtime. Najnowsza próba awaryjna rozliczyła Targ i weszła do Dyktatora. Do weryfikacji pozostaje pełne zachowanie pod obciążeniem. |
| Kosmetyczne | Audyt skupiał się na mechanikach i odporności. Nie odnotowano problemu wizualnego wymagającego poprawki w tym zakresie. |

1. Zaliczyć pełny przebieg awaryjny i skrajny bez pomijania konkurencji. Dokończyć sprawdzenie odświeżania Wyścigu i Buntu, zamknięcia przeglądarki uczestnika i TV oraz powrotu TV w trakcie finału. Porównać po 70 wyników i ranking każdego pokoju. Dwa pełne powtórzenia od początku to około 15 minut samego przebiegu, jeśli API odpowiada stabilnie.
2. Ponowić obciążenie 14 jednocześnie otwartych kontrolerów po scaleniu subskrypcji. Zmierzyć opóźnienie zapisu, potwierdzenie w telefonie oraz częstość `57014` i zerwanych odpowiedzi. Porównać odczyty z metrykami Supabase dostępnymi dla właściciela projektu.
3. Po podłączeniu Vercel sprawdzić publiczny adres, odświeżanie trzech tras, wykorzystanie konta Vercel i rzeczywisty transfer. Na sieci wydarzenia potwierdzić QR, ponowne połączenie telefonu po blokadzie ekranu i powrót TV. Próby na tej infrastrukturze to osobny odbiór.

Do powrotu do samych dwóch pozostałych scenariuszy służy tryb `GAME25_AUDIT_LIVE=1` z konfiguracją konta opisaną w README oraz `npm.cmd run test:e2e -- --grep-invert zwykły --workers=1`.
