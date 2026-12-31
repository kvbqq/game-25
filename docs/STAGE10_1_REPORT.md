# GAME25 · Synchronizacja na publicznym wdrożeniu

## Przyczyna

- Zegar przed zmianą obliczał przesunięcie od nowa przy każdej odpowiedzi RPC. Na publicznym wdrożeniu po sztucznym opóźnieniu odczytu TV do 3,65 s telefon pokazał 11 s, a TV 13 s w tej samej fazie. W innej próbie oba urządzenia przez chwilę pokazywały różne fazy.
- Poprzedni klient pobierał stan gry co 3 s także z działającym Realtime, dodatkowo reagował na rewizje i wznowienia karty. W teście 1 + 13 botów telefon wykonał 116 RPC, TV 106. Każdy utrzymywał jedną subskrypcję i otrzymał 27 rewizji.
- Cron ma harmonogram co 2 s. W 30-minutowym oknie było 780 uruchomień, w tym 4 błędy `job startup timeout`. P95 wyniosło 296 ms, maksimum 12,31 s. Logi PostgreSQL i PostgREST odnotowały też po 28 wpisów o `statement timeout`. W badanej godzinie w 7848 wpisach API GAME25 zliczono jedno HTTP 5xx i zero HTTP 429. Przyczyny błędów startu Cron oraz ich związku z konkretnymi timeoutami RPC nie udało się potwierdzić.

## Naprawa

Zegar klienta odlicza od terminu z Supabase. Kalibracja odrzuca opóźnione próbki i koryguje różnicę zegarów bez cofania odliczania. Odczyty stanu są pojedyncze, scalają powiadomienia i stopniowo zwiększają odstęp po błędzie. Realtime z wolniejszym odczytem kontrolnym jest podstawą synchronizacji. Klient pobiera stan również po wznowieniu i przy upływie terminu fazy. Podczas utraty potwierdzenia stanu sygnalizuje synchronizację i blokuje decyzje.

Zmiany obejmują `src/data/`, wspólny zegar `src/domain/server-clock.ts`, jego użycie w widokach i test Playwright. Konfiguracja publicznych linków korzysta z aliasu nowego wdrożenia `dpl_DG8qTsmwSwct2pHLvPvs9Kuq9PPW`. Zmiany wdrożono bez migracji i bez ingerencji w ustawienia Cron. [Publiczne wdrożenie GAME25](https://game25-peach.vercel.app)

W późniejszej 10-minutowej próbce Cron miał 295 uruchomień, zero błędów, P95 42,8 ms i maksymalny odstęp między zakończeniami 5,0 s. To osobne okno obserwacji tej samej usługi.

## Test po wdrożeniu

Jeden ukończony scenariusz Playwright na Vercel. Czternaście niezależnych kontekstów Chromium z sesjami Supabase Auth oddało po 14 głosów w pięciu rundach. TV pokazał wyniki, a klasyfikacja i powrót do lobby zadziałały po zamknięciu panelu administratora w pierwszej rundzie.

| Pomiar | Wynik |
| --- | --- |
| Rozrzut zegarów wg rund | 1 s, 0 s, 0 s, 0 s, 0 s |
| Rozrzut po odczycie TV opóźnionym do 3,43 s | 0 s |
| Od potwierdzenia ostatniego głosu do widocznych wyników na TV | 315–860 ms |
| Powrót możliwości głosowania po odzyskaniu sieci | 816 ms |
| Ruch w przeglądarkach | 860 RPC, 1220 odebranych rewizji, 16 subskrypcji Realtime |
| Błędy w mierzonych wywołaniach RPC | 0 błędów transportu, 0 HTTP 5xx i 0 HTTP 429 |

Próby przed i po miały różną liczbę klientów, więc ich sumy ruchu nie są bezpośrednio porównywalne. Pierwsze uruchomienie scenariusza 14 kontrolerów zatrzymało się na brakującym polu konfiguracji testu przed startem gry. Test nie obejmował fizycznego telefonu w 5G.

## Dogrywka odbiorcza · 14 grudnia

Poprawki panelu i telefonu wdrożono jako `dpl_5XuopseHsxFmRM6SQYETfMH9sKaR`. Publiczny adres panelu zwrócił HTTP 200 i ten sam pakiet `index-BDVIZVOQ.js` co zweryfikowany build.

- **Regresje lokalne**. Wszystkie osiem wcześniejszych niepowodzeń uzyskało wynik pozytywny w ukierunkowanych próbach. Pięć przeszło już przy pierwszej powtórce po wcześniejszej korekcie odczytów. W trzech odtworzono przedwczesne odblokowanie poleceń administratora. Panel czeka teraz na nową wersję stanu po zapisie. W ostatnim scenariuszu dodatkowo naprawiono oczekiwanie telefonu na pierwszy odczyt lobby po dołączeniu bez Realtime. Lint i build z kontrolą typów przeszły.
- **Targ na Vercelu**. W jednej rundzie 14 pełnych kontrolerów wysłało ceny w odstępie 9 ms. Wszystkie odpowiedzi przyszły w 251 ms, każda z HTTP 200 i potwierdzeniem zapisu. Sprawdzono 28 ofert i wyniki TV. Zero błędów RPC, HTTP 429 i 57014. W 291 wpisach PostgreSQL z pięciominutowego okna próby nie znaleziono timeoutu zapytania. Pomiar poprzedził wdrożenie poprawki panelu i dołączania do lobby.
- **Cron**. Po każdym z czterech błędów startu na Supabase wystąpiło udane wykonanie. Od zakończenia błędu do kolejnego sukcesu minęło maksymalnie 18,57 s. Lokalnie potwierdzono ponowienie ujawnienia i księgowania bez duplikatów, automatyczne przejście po 12 s zwłoki oraz pauzę negocjacji Targu po 31 s. Przy zwłoce co najmniej 30 s negocjacje wymagają ręcznego wznowienia. Trwała niedostępność harmonogramu lub powtarzalny błąd transakcji może zatrzymać postęp.
- **Tajność przed migracją 036**. Zdalna projekcja ujawniała indywidualne głosy po zakończeniu i w historii.

## Wdrożenie i odbiór końcowy · 14 grudnia

- Migracja `20261203003600_minority_privacy.sql` wdrożona na game25-dev. Plan po wdrożeniu pusty. Oba dawne warianty zwracają wyłącznie wyniki zbiorcze, również dla starszych gier. Usunięto opcję ujawniania i listy kolorów. Ponowienie po zamknięciu rundy automatycznej potwierdza sam zapis. Punktacja i klasyfikacja przeszły kontrolę.
- Vercel `dpl_J3uUfSyYXxd3vBPCFU4rHBMQzZ39`. Gest zaczęty na jednym z suwaków cen jest zarezerwowany dla suwaka. Chromium w profilu Pixel 5 przeszło przeciąganie dotykowe i przewijanie poza suwakiem. WebKit w profilu iPhone 13 przeszedł dotknięcia i przeciąganie wskaźnikiem. Menu gestów Chrome na fizycznym iPhonie pozostaje do sprawdzenia. Lint, typy, build, pięć testów SQL oraz ukierunkowane próby interfejsu przeszły.
- Jeden turniej na publicznym adresie, 14 kontrolerów Chromium, TV i panel. Test wysyłał decyzje przez RPC z sesji kontrolerów. Mniejszość i Targ przeszły kontrolę rozliczeń oraz rankingu. Historia Mniejszości zachowała tajność dla administratora, TV i dwóch graczy.
- **Odbiór przerwany w Dyktatorze**. W drugiej rundzie zapisano 12 głosów w turze 2 i 0 w turze 3. Klient testowy zgłosił błąd transportu `game25_dictator_decide`. W oknie 19:18:25–19:19:20 czasu polskiego PostgREST odnotował sześć timeoutów 57014, Cron jeden błąd. Brak przypisania konkretnego timeoutu do żądania testera. Test zamknął izolowany pokój. Środkowy Wyścig, Bunt na Statku i finał pozostały poza tą próbą.

## Dyktator · diagnoza i plan wznowienia prac

14 grudnia 2026, Warszawa. W szerszym oknie 19:17:55–19:19:30 PostgreSQL i PostgREST odnotowały po 7 timeoutów zapytań. To dwa źródła dla tego samego incydentu. Cron czekał na start od 19:18:27,790 do 19:18:40,826. Pierwszy timeout SQL wystąpił o 19:18:39,775. Kolejne wykonanie Cron zakończyło się sukcesem o 19:18:50,276.

Od 19:18:54 do 19:19:07 PostgreSQL zarejestrował 21 oczekiwań na blokadę tego samego wiersza `game25_private.tournaments` (OID 17661, maks. 5667 ms) i 4 oczekiwania na transakcje (maks. 3494 ms). Obie grupy mają odpowiadające wpisy o uzyskaniu blokady. Nie sumować tych czasów. RPC decyzji i odczyt telefonu z `p_touch=true` używają `FOR UPDATE` na turnieju. Równoczesne odświeżenia mogą więc wydłużać kolejkę głosów. Brak wpisów o zakleszczeniu, wyczerpaniu połączeń lub pamięci. Początek spowolnienia poprzedza zarejestrowaną kolejkę. Brakuje metryk CPU, I/O i identyfikatora blokującego zapytania do przypisania pierwotnej przyczyny. Końcowy błąd SDK nie zawierał statusu HTTP ani SQLSTATE.

**Czy można było kontynuować?** Tak, po przywróceniu łączności, dopóki pokój był aktywny. Faza `dict_vote` czeka na komplet również po 00:00. Po odświeżeniu w tej samej sesji uczestnik sprawdza potwierdzenie. Przy braku potwierdzonego głosu ponownie wybiera i zatwierdza decyzję. W turze 3 brakowało wszystkich 12 głosów. Samo odświeżenie nie wysyła decyzji. Powtórzenie z tym samym `p_request` i treścią jest idempotentne, a ograniczenie unikalności chroni również po przeładowaniu. Wniosek wynika z kodu i stanu bazy. Test miał limit 10 s na próbę i do 3 prób z tym samym UUID. Po błędzie procedura kończąca test anulowała grę, więc tego pokoju nie można już wznowić.

### Następny etap

1. W `e2e/live-support.ts` i `e2e/audit-live.spec.ts` zapisać numer próby, czas UTC, czas trwania, typ błędu transportu, HTTP i SQLSTATE. Bez danych głosu, tokenów i kodów pokoju. Po wyczerpaniu prób sprawdzić fazę, turę i potwierdzenie w sesji gracza przed zakończeniem testu. Odróżnić brak odpowiedzi od odrzucenia decyzji.
2. Odtworzyć tylko dwie nominacje w drugiej rundzie Dyktatora w izolowanym pokoju z 14 kontrolerami. Podczas 12 równoczesnych głosów zebrać `pg_blocking_pids`, `wait_event`, wiek transakcji i nazwy RPC oraz porównać w tym samym oknie CPU, I/O, pulę połączeń i Cron w Supabase. Sprawdzić udział `game25_player_snapshot` oraz pierwszą transakcję blokującą.
3. Jeśli blokuje odświeżanie obecności, rozdzielić w `src/views/PlayView.tsx` i `src/data/lobby-hooks.ts` zwykły odczyt z `p_touch=false` od rzadszego potwierdzenia obecności. Zweryfikować aktualizację po powrocie i unieważnieniu sesji. Jeśli konieczna jest zmiana SQL, przygotować następną migrację z warunkową aktualizacją uczestnika. Zachować atomowość decyzji, kontrolę sesji i zgodną kolejność blokad z automatem.
4. W teście przerwać raz żądanie przed zapisem, raz odpowiedź po zapisie. Potwierdzić po przeładowaniu właściwą turę, 12 różnych decyzji, jedno rozstrzygnięcie i przejście Cron. Sprawdzić brak 57014 i błędów transportu w próbie bez sztucznych awarii. Dopiero po tych kontrolach zdecydować o kolejnym pełnym odbiorze.
