# GAME25 | Weryfikacja zdalna Mniejszości

Próby wykonano 3 grudnia 2026 r. na `game25-dev`. Playwright otwierał frontend przez `http://127.0.0.1:4173` i korzystał z rzeczywistego Supabase Auth, PostgREST oraz WebSocket Realtime. Automatyzację wykonywał zaplanowany Supabase Cron. Rozgrywki utworzono przez `game25_test_create`, z osobnym właścicielem testowym.

## Powtórzenie po przekazaniu konta testowego

Runner odczytał poświadczenia z zaszyfrowanego pliku Windows i ponownie użył 16 istniejących sesji gości. Główny zestaw uruchomiono poleceniem `npm.cmd run test:e2e -- --workers 1 --reporter=list,json --output=test-results/stage-3-7-live` w trybie `GAME25_LIVE_TESTS=1`.

| Runda z 14 osobami | Uczestnicy bez głosu | Ważne głosy | Negocjacje → głosowanie | Termin głosowania → wyniki |
|---|---:|---:|---:|---:|
| 1 | 0 | 14 | 1,058 s | 1,228 s |
| 2 | 1 | 13 | 1,068 s | 1,163 s |
| 3 | 3 | 11 | 1,056 s | 1,122 s |
| 4 | 9 | 5 | 1,189 s | 1,101 s |
| 5 | 14 | 0 | 1,065 s | 1,122 s |

W odczycie po odświeżeniu wszystkie trzy zegary pokazały 6 sekund, zgodnie z terminem serwera. Opóźniony głos wysłano około 645 ms przed końcem fazy według projekcji zegara klienta. Serwer przyjął decyzję. W drugim przebiegu ponowiono również wysłanie tej samej decyzji, utratę odpowiedzi HTTP po zapisie oraz odrzucenie zapisu po terminie.

Odczyt księgi obu nowych pokojów potwierdził po pięć rozliczonych rund, 14 wpisów dla 14 różnych uczestników i 13 poprawnie rozstrzygniętych remisów na drugim miejscu. Punkty zwycięzców to 12 i 20 w grze oraz po 10,0 w rankingu. Oba pokoje wróciły do lobby, a po teście runner zakończył oba turnieje testowe. W ich diagnostyce odnotowano 0 błędów automatyzacji.

Niezależna próbka 194 zakończonych wykonań Cron od początku powtórzenia wykazała 194 sukcesy. Mediana odstępu startów wyniosła 2,015 s, 95. percentyl 2,136 s, a maksimum 3,297 s. 95. percentyl czasu wykonania wyniósł 0,019 s. W 29 automatycznych przejściach ocenionych z dziennika bazy opóźnienie wyniosło od 0,021 do 1,631 s. Od tego pomiaru wyłączono głosowania botów zamknięte natychmiast po komplecie głosów.

W schodkowej próbie obecności panel rozpoznał 1, 3, 9 i 14 rozłączonych odpowiednio po 66, 79, 92 i 106 sekundach od początku pomiaru. Poszczególne grupy przestawały wysyłać zgłoszenia co 13 sekund, dlatego wynik od ostatniego zgłoszenia danej grupy wyniósł około 66–67 sekund. Po wznowieniu zgłoszeń panel ponownie rozpoznał wszystkich 14 uczestników jako połączonych.

W oddzielnym pokoju otwarto równocześnie 14 kanałów uczestników i kontrolny kanał TV. Po zamknięciu 0, 1, 3, 9 i 14 kanałów ta sama rewizja dotarła odpowiednio do 14, 13, 11, 5 i 0 uczestników. Ekran TV otrzymywał każdą rewizję. Po ponownym połączeniu wszyscy odczytali bieżącą rewizję i odebrali kolejną zmianę. W tym samym pokoju zweryfikowano wariant ujawniania po rundzie. Drugi uczestnik, administrator i TV otrzymali kolor dopiero po ujawnieniu wyniku rundy, a ranking generalny nadal zawierał punkty sprzed rozliczenia konkurencji.

Zaliczono wszystkie 4 scenariusze głównego przebiegu, osobną próbę 14 kanałów i osobną próbę QR/LAN przez adres IPv4 komputera. Liczba nowych rejestracji anonimowych w powtórzeniu wyniosła 0. Lokalnie zaliczono także 6 testów Chromium. Surowe wyniki i pomiary zapisano w ignorowanym przez Git katalogu `test-results`. Zmiany tego powtórzenia objęły `e2e/live.spec.ts`, `e2e/live-support.ts`, `e2e/lan.spec.ts`, `supabase/automation.test.ts` i raport.

W lokalnym teście sprzątania dwa pokoje mogły otrzymać identyczny czas utworzenia. Reguła wyboru rozstrzygała remis identyfikatorem, a test zakładał kolejność tworzenia. W `supabase/automation.test.ts` starsza poczekalnia ma teraz jawnie wcześniejszy czas w danych testowych. Trzy ponowienia scenariusza i pełna seria 45 testów zakończyły się powodzeniem. Przeszły też lint, typecheck, build i symulator 14 sesji. Dry-run Supabase zwrócił aktualny stan migracji.

## Zdalne rozgrywki

| Próba | Rzeczywisty wynik |
|---|---|
| 14 niezależnych sesji Auth, 5 rund | Rozgrywka przeszła od zasad do lobby. Liczby ważnych głosów to **14, 13, 11, 5, 0**. Pierwsze 14 decyzji wysłano równolegle. Głos wysłany w ostatniej sekundzie został zapisany. Głosy po terminie zostały odrzucone. |
| Utrata odpowiedzi po zapisie | Playwright przekazał żądanie do zdalnego API, odebrał potwierdzenie serwera i przerwał odpowiedź do karty. Uczestnik zobaczył potwierdzenie po ponownym odczycie zapisanej decyzji. |
| Ponawianie, księga i ranking | Powtórzenie tego samego głosu nie zwiększyło licznika. SQL potwierdził 14 wpisów księgi i 14 odrębnych uczestników w każdej grze. Zwycięzcy uzyskali odpowiednio 12 i 20 punktów gry oraz po 10,0 w rankingu. Pozostałe 13 osób w każdym pokoju zajęło ex aequo drugie miejsce z 0 punktów gry i 4,6 po zaokrągleniu rankingu. |
| Trzy widoki i kierowanie grą | Administrator, telefon i TV odebrały rzeczywiste zdarzenia Realtime. Odświeżono wszystkie trzy karty. Po zamknięciu panelu Cron przeprowadził grę do końca. Telefon i TV pokazały ranking lobby po rozliczeniu. |
| 1 człowiek + 13 botów, 5 rund | Każda runda miała 14 głosów. Najmniejsza drużyna otrzymała 4 punkty w każdej rundzie. Boty i zmiany faz obsłużył Cron. Gra automatycznie rozliczyła klasyfikację i wróciła do lobby. |
| Obecność grupy na rzeczywistej bazie | Po schodkowym zakończeniu zgłoszeń aktywności panel odczytał kolejno 1, 3, 9 i 14 rozłączonych. Po wznowieniu zgłoszeń wrócił wynik 14 połączonych i 0 rozłączonych. |
| QR i LAN, osobny tryb | Chromium z tego komputera zdekodował QR i otworzył formularz dołączenia przez adres IPv4 laptopa. |

W pierwszym uruchomieniu powstało 16 anonimowych sesji. Te same sesje obsłużyły oba składy oraz próby przejęcia dostępu i obecności. Tokeny gości można ponownie wykorzystać z zaszyfrowanej puli poza repozytorium. Scenariusze biegną sekwencyjnie, aby ograniczyć rejestracje i liczbę jednocześnie otwartych połączeń. [Limity Auth](https://supabase.com/docs/guides/auth/rate-limits) · [Limity Realtime](https://supabase.com/docs/guides/realtime/limits)

## Uprawnienia i tajność na game25-dev

| Rola | Rzeczywiste sprawdzenie |
|---|---|
| Użytkownik bez sesji | RPC silnika odrzucone przez PostgREST. Odczyt wiersza z rewizją pokoju nie zwrócił danych. Zakazane było też czytanie prywatnych tabel. W osobnej próbie ten klient nie otrzymał zdarzenia Realtime, które odebrał uprawniony ekran. |
| Uczestnik i drugi uczestnik tego samego pokoju | Własna sesja mogła głosować i pobierać projekcję dla uczestnika. Diagnostyka administratora i prywatne tabele zwróciły odmowę. Serwer wydał treść indywidualnych decyzji dopiero po zakończeniu gry w użytym wariancie ujawniania. |
| Uczestnik innego testowego pokoju | Przed przeniesieniem dostępu nie otrzymał projekcji, wiersza rewizji ani zdarzeń Realtime z obcego pokoju. Równolegle uprawniona sesja odebrała ten sam strumień zmian. |
| Administrator będący także graczem | Konto operatora i sesja gracza działały osobno. Panel i TV widziały publiczne agregaty. Administrator przez PostgREST nie mógł odczytać prywatnych tabel. |
| Unieważniona sesja uczestnika | Po przeniesieniu dostępu stara sesja nie mogła odczytać gry, pobrać kodu ani ponowić głosu. Wiersz Realtime był niewidoczny. Kanał starej sesji nie otrzymał końcowej rewizji pokoju. |
| Telewizor | Otrzymywał uprawnione projekcje i zdarzenia, lecz nie mógł zagłosować, odczytać diagnostyki ani sięgnąć do prywatnych tabel. |

Sprawdzany ładunek Realtime zawierał wyłącznie `tournament_id` i `revision`. Bezpośrednie próby obejmowały prywatne tabele głosów, gotowości, księgi i sesji uczestników. Warianty ujawniania po konkurencji i po rundzie zweryfikowano na zdalnym Supabase.

## Wykryte problemy i poprawki

- Wspólny runner uzależniał całą próbę live od adresu LAN, ponieważ scenariusz Realtime oczekiwał też QR. Osobne tryby localhost i LAN zaliczyły próby na rzeczywistej konfiguracji.
- Poprzedni scenariusz botów kończył się po jednej rundzie, a próba 14 osób tworzyła zwykły pokój. Oba rozszerzone scenariusze przeszły pięć rund w pokojach oznaczonych jako testowe.
- Następne przebiegi zużywały nowe sesje gości. Osobna próba Realtime odczytała zaszyfrowaną pulę i ponownie użyła 16 istniejących sesji, przy 0 nowych rejestracji.
- Zmiany objęły `playwright.config.ts`, `e2e/live.spec.ts`, `e2e/live-support.ts`, `e2e/lan.spec.ts` i dokumentację. Dry-run migracji potwierdził aktualną bazę.

## Czasy

Opóźnienia faz obliczono ze zdarzeń PostgreSQL w pokojach testowych. Od różnicy serwerowych znaczników rozpoczęcia i przejścia odjęto skonfigurowany czas poprzedniej fazy. Próba zawiera tylko kolejne automatyczne przejścia. Wyłączono głosowania botów zamykane przed terminem po komplecie głosów.

| Faza, której termin upłynął | Próbki | Mediana | Zakres |
|---|---:|---:|---:|
| Zasady | 2 | 0,969 s | 0,646–1,293 s |
| Negocjacje | 10 | 1,064 s | 1,033–1,177 s |
| Głosowanie | 5 | 1,144 s | 1,109–1,219 s |
| Wyniki rundy | 10 | 0,538 s | 0,024–1,162 s |
| Klasyfikacja i powrót do lobby | 2 | 0,581 s | 0,094–1,067 s |

W próbce 120 wykonań zadania wszystkie zakończyły się powodzeniem. Mediana odstępu startów wyniosła **2,015 s**, 95. percentyl **2,017 s**, a maksimum **2,076 s**. 95. percentyl czasu wykonania wyniósł **0,006 s**. Jest to osobna próbka pracy harmonogramu. Test trzech zegarów po odświeżeniu mieścił się w różnicy do 2 sekund między widokami i do 3 sekund względem odczytu terminu serwera.

## Utrata połączenia grupy

Zdalna gra objęła 1, 3, 9 i 14 brakujących uczestników. W ostatniej rundzie telefon i telewizor były w trybie offline, karta administratora była zamknięta, a pozostali uczestnicy przestali wysyłać żądania. Serwer zakończył głosowanie bez głosów i rozliczył konkurencję. Ten przypadek sprawdza skutki braku ruchu urządzeń, bez ingerencji w łącze lub wspólny harmonogram projektu.

Obecność wynika z ostatniego zapisu aktywności `last_seen_at`. Telefon odczytuje poczekalnię co 15 sekund, a serwer aktualizuje znacznik najwyżej raz na 12 sekund dla uczestnika. Po 65 sekundach bez świeżego znacznika diagnostyka uznaje go za rozłączonego. Przy regularnych odczytach licząc od faktycznej utraty sieci daje to zwykle około 50–65 sekund do zmiany klasyfikacji, z dodatkowym czasem do odświeżenia licznika w widoku. Uśpiona karta i telefon bez internetu mogą z perspektywy serwera wyglądać tak samo. [Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API)

| Opcja | Zalety i ograniczenia |
|---|---|
| Alarm i ręczna pauza | Administrator może uwzględnić sytuację na sali. Pojedynczy licznik obecności nadaje się do ostrzeżenia, a opóźnienie może przekroczyć długość głosowania. Podczas awarii łącza administratora jego urządzenie też może stracić dostęp do pauzy. |
| Automatyczna pauza na podstawie większości wygasłych heartbeatów | Łatwa do automatyzacji. Wspólne blokowanie telefonów po negocjacjach może wywołać fałszywą pauzę, a przy krótkiej fazie alarm nadejdzie po terminie. |
| Krótszy sygnał obecności połączony z niezależnym potwierdzeniem | Może skrócić wykrywanie, jeśli znajdzie się niezależny sygnał, np. utrata dostępu potwierdzona z innej sieci albo brak aktywności wcześniej widocznych kart przy zachowanej telemetrii z TV. Wymaga prób na telefonach oraz ochrony przed pauzowaniem po samym przejściu urządzeń w tło. |

Rekomendacja dla obecnego etapu to utrzymanie ręcznej pauzy i traktowanie wskaźnika obecności jako sygnału diagnostycznego. Decyzję o automatycznej pauzie warto podjąć po porównaniu normalnego uśpienia telefonów z awarią sieci podczas głosowania. Próg 30 sekund obowiązujący dziś dotyczy przekroczenia terminu fazy przez serwerowy automat. Co najmniej 30 sekund po terminie negocjacji lub głosowania automat zapisuje pauzę z pełnym czasem tej samej fazy do wznowienia. Późniejsze wykonanie fazy prezentacyjnej przydziela pełny czas nowej fazie. Politykę awarii Cron sprawdzono lokalnie bez zatrzymywania zdalnego zadania.

## Wyłącznie lokalnie i na fizycznych urządzeniach

- W etapie 3.7 zaliczono 45 testów Vitest, 6 lokalnych testów Chromium, lint, typecheck, build i symulator 14 sesji. Zdalnie zaliczono 4 scenariusze Playwright oraz osobną próbę QR/LAN.
- Lokalne testy obejmują wymuszone błędy ujawnienia i księgowania, wielogodzinną przerwę wykonania automatu, dokładną granicę pauzy i symulowane zamrożenie Chromium. Wyniki opisuje [raport odporności](RESILIENCE_REPORT.md).
- Na fizycznych Androidzie i iPhonie pozostaje zbadać wygaszenie ekranu, blokadę na kilka minut, przełączanie Safari lub Chrome z inną aplikacją, zmianę Wi‑Fi na dane i powrót w ostatnich sekundach głosowania. W sieci wydarzenia pozostają osobne próby aparatu i QR, izolacji urządzeń Wi‑Fi, telewizora, przejścia całej grupy między sieciami oraz grupowego uśpienia bez utraty internetu.
- Równoległy zapis głosów sprawdzono w pełnej grze, a dostarczanie do 14 kanałów Realtime w osobnej próbie z pojedynczymi rewizjami. Do sprawdzenia na sieci wydarzenia pozostaje jedna pełna rozgrywka z 14 fizycznych telefonów przy równoczesnej serii zapisów i subskrypcjach Realtime.

## Gotowość

Wyniki potwierdzają działanie serwerowego cyklu gry, bezpieczeństwo projekcji i jednokrotne rozliczenie w zweryfikowanych scenariuszach na zdalnym Supabase. Infrastruktura stanowi bazę do dalszej implementacji konkurencji w środowisku deweloperskim. Gotowość na wydarzenie wymaga wymienionych prób sprzętowych. Najważniejsze otwarte ryzyko to odróżnienie rzeczywistej utraty sieci od uśpienia urządzeń.
