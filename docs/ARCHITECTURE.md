# GAME25 | Architektura proponowana

Stack roboczy: React + TypeScript + Vite, React Router, Tailwind opcjonalnie, Supabase (PostgreSQL, Auth, Realtime), Vercel dla frontendu, Git/GitHub, Vitest i Playwright. Konkretne wersje dobieramy po sprawdzeniu zgodności lokalnego Node.js; zapisujemy lockfile. Nie zakładamy, że aktualnie zainstalowana wersja Node jest wspierana przez każdy hosting. Zastosować wersję LTS wspieraną przez zależności i hosting, jeśli potrzebna zmiana. Bez własnej domeny można testować i wdrażać pod adresem hostingu. Nie potrzebujemy AI podczas rozgrywki.

## Granice systemu

`/admin`: oddzielnie uwierzytelniony operator, publiczne dane i sterowanie. `/play`: uczestnik, sesja powiązana z jednym graczem. `/display`: wyłącznie projekcja publiczna z autoryzacją odpowiednią do prywatnego wydarzenia. Rozdziel sesję operatora i gracza, nawet jeśli należą do jednej osoby. Samo ukrycie routingu nie jest zabezpieczeniem.

Proponowany model: tournaments, participants, game_instances, game_memberships, game_configs, phases/rounds, private_actions, private_game_state, public_events/public_state, score_ledger, checkpoints. Nazwy i schema mogą zostać doprecyzowane w implementacji. Stan i rozliczenia w transakcjach PostgreSQL / kontrolowanych funkcjach RPC, ewentualnie funkcje serwerowe jako wąskie API. Jeden autorytatywny mechanizm rozliczeń, nie powielaj reguł na kliencie i serwerze bez testów zgodności. Preferuj prostą transakcyjną ścieżkę nad wieloma niezależnymi zapisami.

Role i tajemnice nie są odczytywalne przez nieuprawnionych użytkowników poprzez API lub Realtime. RLS i ograniczone uprawnienia tabel oraz funkcji mają być weryfikowane testami negatywnymi. Funkcje `SECURITY DEFINER` sprawdzają tożsamość i zakres danych, mają pusty `search_path` i ograniczone granty. Klucze administracyjne pozostają po stronie serwera. Ekran publiczny otrzymuje imiona aktywnych uczestników, agregaty i publiczny stan turnieju.

Akcje użytkowników mają `game_id`, wersję fazy albo identyfikator rundy, aktora z sesji i klucz idempotencji. Transakcyjna walidacja określa wynik równoczesnego głosu i zamknięcia. Serwer od etapu 3.5 domyślnie uruchamia przejścia według zapisanych terminów. Po ponownym połączeniu klient pobiera własną projekcję stanu. Realtime powiadamia o zmianie, a stan i historia pozostają w bazie.

Checkpointy przed rozliczeniem i kontrolowany recovery. Przywracanie nie może dowolnie edytować punktów ani ujawniać tajemnic adminowi; konieczny dziennik i jawny powód. Szczegóły odzyskiwania uzgodnić przed produkcją. Backup bazy i eksport zatwierdzonych wyników. Środowiska testowe i właściwe rozdzielone, najlepiej osobne projekty. Testowy tryb botów i podglądu sekretów nie może działać dla produkcyjnego turnieju.

## Pierwszy etap

Szkielet repozytorium, trzy responsywne widoki, konfiguracja nazwy, typy domenowe, testy podstawowe i dokumentacja uruchomienia. Jeśli brak projektu Supabase/kluczy, nie udawać prawdziwego lobby: wyraźnie oznaczyć ekran jako makietę, zbudować kontrakt interfejsu i pozostawić integrację jako następne zadanie. Potem prawdziwe lobby z serwerem i testami na wielu sesjach. Nie instalować zbędnych globalnych pakietów, nie wdrażać bez zgody.

## Etap 2 — poczekalnia

- Administrator loguje się przez Supabase Auth e-mailem i hasłem. Dostęp wymaga wpisu na liście `game25_private.admins`, a operacje sprawdzają właściciela turnieju. Uczestnik i TV korzystają z odrębnych anonimowych sesji Auth. TV otrzymuje dostęp przez prywatny link z losowym tokenem w fragmencie adresu.
- Gracz dołącza z kodem pokoju i imieniem. QR koduje adres `/play?room=…` dostępny z telefonu. Kod pokoju wskazuje turniej. Powiązanie UID z uczestnikiem tworzy baza danych po sprawdzeniu rejestracji, nazwy i wolnych miejsc.
- Przeniesienie dostępu zachowuje identyfikator uczestnika, unieważnia powiązanie poprzedniej sesji i wymienia kod odzyskiwania. Baza zapisuje skrót kodu. Wydanie kodu jest przypisane do aktora i identyfikatora żądania, dzięki czemu ponowienie może zwrócić aktualny kod bez powtórzenia operacji. Po resecie administrator przekazuje osobny jednorazowy kod przejęcia dostępu.
- Operacje wpływające na skład i stan turnieju blokują ten sam wiersz turnieju w transakcji. Limit 15 dotyczy aktywnych graczy, również przy przywracaniu. Stare żądanie sterowania nie zastąpi aktualnego stanu po zmianie wersji.
- `public.game25_updates` publikuje wyłącznie identyfikator turnieju i rewizję. RLS udostępnia rekord wyłącznie właścicielowi, bieżącej sesji przypisanego gracza lub autoryzowanemu ekranowi TV. Po powiadomieniu, odzyskaniu połączenia i okresowo widoki pobierają właściwy stan przez RPC. Po 65 sekundach od ostatniego heartbeat uczestnik jest uznawany za rozłączonego.
- Próby dołączenia, odzyskania i autoryzacji TV są limitowane. Supabase Auth stosuje limity logowań anonimowych. W zaufanej sieci lokalnej Turnstile jest opcjonalny. Udostępnienie rejestracji poza tą siecią wymaga konfiguracji CAPTCHA.

## Etap 3 — silnik i Mniejszość

- `game_modules`, `game_instances`, `game_roster`, `game_rounds`, `game_decisions` i `score_ledger` stanowią wspólną podstawę. `game_decisions` potwierdza oddanie decyzji bez jej treści. Mniejszość i Targ przechowują treść decyzji w prywatnych tabelach swoich modułów.
- Pierwsze rozpoczęcie zamraża konfigurację i skład instancji. Operacje administratora i głosy blokują ten sam wiersz turnieju. Administrator podaje identyfikator żądania i wersję stanu, a głos ma unikalny klucz rundy i gracza. Reset sesji od razu pozbawia poprzedni UID prawa głosowania. Dzienniki zapisują operację, aktora, etap i uzasadnienie bez zapisów głosów i kodów dostępu.
- Mniejszość zwraca zbiorczy wynik rundy i po rozliczeniu końcową klasyfikację. Pole `ballots` pozostaje puste (`null`) w bieżącym stanie, ostatniej grze i historii, także dla starszych konfiguracji. Ponowienie po zamknięciu rundy automatycznej potwierdza sam fakt zapisu niezależnie od podanego koloru.
- Timer zapisuje serwerowy termin albo czas pozostały po zatrzymaniu. Klient szacuje przesunięcie własnego zegara z odpowiedzi RPC. Dotychczasowy ręczny silnik nadal obsługuje instancje utworzone przed etapem 3.5 i awaryjny tryb ręczny.
- Rejestr punktów zapisuje wyniki tylko przy oficjalnym rozliczeniu, pomijając rundę próbną i anulowane instancje. Punkt to 360 360 jednostek zapisu, co zachowuje dokładność dla wszystkich mianowników 1–14 także przy średniej za miejsca objęte remisem. Jedna konkurencja danego modułu może zostać zaksięgowana w turnieju raz.
- Nowe kody pokojów mają sześć równomiernie losowanych cyfr. Nowe kody odzyskiwania mają osiem znaków z 32-znakowego alfabetu i są generowane w bazie przy użyciu HMAC. Dotychczasowe skróty i powtórzenia wcześniej zaakceptowanych żądań zachowują obsługę.

## Interaktywne turnieje testowe

- Serwer tworzy testowe pokoje z osobnym znacznikiem. Kontrole botów wymagają testowego pokoju oraz zalogowanego właściciela. Bot to uczestnik z własną tożsamością w bazie, bez konta Auth, sesji gracza i kodu odzyskiwania.
- Przy otwarciu głosowania prywatna kolejka `bot_jobs` przechowuje zaplanowaną decyzję dla każdego bota i losowy termin. Mniejszość ma moduł losowania i opcjonalnego rozkładu barw botów. Moduł dostaje skład botów i scenariusz, a nie treść decyzji innych uczestników.
- Serwer obsługuje gotowe zadania botów w otwartym głosowaniu. Zarówno głos bota, jak i człowieka trafia przez tę samą funkcję zapisu z ograniczeniem jednej decyzji na rundę. Rozliczenie, ujawnienie i ranking są wspólne. Realtime publikuje wyłącznie powiadomienie o zmianie.
- Reset testowego pokoju zachowuje jego identyfikatory i historię w archiwum, a panel przechodzi do nowego pokoju z nowym kodem. Wycofany bot znika z aktywnego składu, a jego oficjalne wyniki pozostają w rankingu. Symulator terminalowy nadal działa na osobnej bazie lokalnej.

## Etap 3.5 — automatyzacja serwerowa

- Supabase Cron wykonuje prywatną funkcję `game25_private.run_automation()` co 2 sekundy. Funkcja obsługuje boty, zamyka fazy czasowe po terminie i zamyka fazy decyzji po komplecie. `phase_decisions` wyznacza wymaganych uczestników i potwierdzenia. Ceny i głosy wymagają całego składu gry, a nagroda tylko zwycięzców. Walidacje zapisów i krok modułu korzystają z blokady tego samego wiersza turnieju.
- Zadanie wykonuje najwyżej jedno przejście dla pokoju w danym przebiegu, a czas kolejnej fazy wyznacza od rzeczywistej zmiany. Pauza zapisuje pozostały czas oraz zawiesza oczekujące akcje botów. Wersja silnika i jednoznaczne wpisy księgi chronią przed podwójnym rozliczeniem. Przeglądarki odświeżają projekcje i wyświetlają zegar.
- Panel wymaga świeżego odczytu `automation_health` do rozpoczęcia automatycznej konkurencji. Brak aktywnego harmonogramu lub wstrzymanie projektu Supabase zatrzymuje automat. Obsługa wznowienia jest testowana w lokalnym PostgreSQL z bezpośrednimi wywołaniami tej samej funkcji. Migracja rejestracji Cron jest przeznaczona dla hostowanego Supabase lub zgodnego środowiska z `pg_cron`.
- Sprzątanie wymaga właściciela, podglądu z odciskiem i osobnego potwierdzenia wybranych identyfikatorów. RPC ponownie sprawdza kwalifikację po zablokowaniu pokoi. Aktywne oraz zakończone turnieje właściwe są chronione. Konta Auth nie są częścią czyszczenia pokojów.

## Odporność połączenia i diagnostyka

- Po odzyskaniu sieci, powrocie do karty lub odtworzeniu strony z pamięci przeglądarki klient anuluje poprzedni odczyt i pobiera bieżącą projekcję. Podczas ponownej synchronizacji stary widok pozostaje dostępny do odczytu. Głos zawsze wskazuje konkretną instancję i rundę. Klient nie wysyła go ponownie automatycznie i nie potwierdza zapisu bez flagi `yourVoted` z serwera.
- Odczyty poczekalni i silnika współdzielą jeden kanał rewizji dla danego klienta Supabase i pokoju. Seria powiadomień w oknie 180 ms wyzwala po jednym odczycie każdej potrzebnej projekcji. Subskrypcja po połączeniu, odczyt po decyzji, odzyskanie sieci i okresowe odpytywanie pozostają niezależnymi wyzwalaczami aktualizacji.
- Po utracie odpowiedzi zapisany głos pozostaje w rundzie, a kolejny odczyt pokaże potwierdzenie. Przy niedostarczonym żądaniu uczestnik może ponowić decyzję w nadal otwartej rundzie. Po przeniesieniu dostępu serwer sprawdza aktualny UID pod tą samą blokadą turnieju co zapis głosu. Kod odzyskiwania jest odtwarzany na żądanie z metadanych wydania i weryfikowany względem bieżącego skrótu. RPC udostępnia go wyłącznie powiązanej, nieodwołanej sesji gracza.
- Gdy termin negocjacji jest przekroczony o co najmniej 30 s, automat wstrzymuje tę fazę. Wznowienie przez administratora daje pełny skonfigurowany czas negocjacji. Oczekiwanie przy 00:00 w fazie decyzji nie uruchamia pauzy awaryjnej. Po odzyskaniu sesji uczestnik może zatwierdzić brakującą decyzję w nadal otwartej fazie.
- Blokada transakcyjna dopuszcza jeden przebieg automatu, a blokada wiersza porządkuje go względem operacji administratora i głosów. Błąd ujawnienia lub księgowania cofa zmiany danego pokoju. Następne wywołanie ponawia krok. Diagnostyka właściciela pokazuje jedynie ostatni kod SQLSTATE i czas błędu pokoju, ostatni poprawny przebieg, fazę z terminem oraz liczbę połączonych i rozłączonych aktywnych graczy bez botów.

## Targ i dźwięk

- Targ zapisuje aktualne produkty, zamrożone składy z rund, ceny, użycie zdolności i decyzje nagrody w prywatnym schemacie. Jedna zdolność ma wspólny klucz uczestnika, instancji i zakresu próbnego. Projekcja maskuje rezultat SEKRETU po stronie SQL, razem z autorami i wpływem na sumy. Projekcja zaufanego TV i operatora pomija prywatne opcje gracza. ZMIANA jest publicznym rekordem z jednoznacznym identyfikatorem.
- Uczestnik otrzymuje od serwera wynik wyłącznie w fazie ujawnienia tej rundy oraz świeże ZMIANY potrzebne do powiadomienia. Projekcja finału zawiera klasyfikację i pełne wyniki wcześniej utajnionych rynków. Pełne dane poprzednich rund pozostają w bazie.
- Targ księguje dokładne całkowite jednostki zarobków w kolumnie `bigint`. Księga wspólna zaczyna wpływać na ranking dopiero po rozstrzygnięciu nagrody i zakończeniu instancji. Awaryjne wcześniejsze zakończenie rund prowadzi do pełnego ujawnienia i wyboru nagrody.
- TV odtwarza krótkie efekty Web Audio po włączeniu przez operatora. Wyzwalacze korzystają z publicznych faz, zmian rynku i terminu serwera. Identyfikator fazy, rundy i zdarzenia ogranicza ponowienia. Pierwsza projekcja i pierwsza projekcja po powrocie sieci są punktem odniesienia dla następnych zdarzeń.
- ZMIANA i ręczny odsłuch korzystają z osobnej ścieżki, która ścisza równoczesne odliczanie. Wspólne wyjście obsługuje głośność i wyciszenie. TV pokazuje przycisk wznowienia po zawieszeniu kontekstu audio przez przeglądarkę.

## Dyktator

- Tabele `dictator_members`, `dictator_state`, `dictator_attempts`, `dictator_choices` i `dictator_abilities` pozostają w prywatnym schemacie z RLS. Osobna tabela wydarzeń zawiera wyłącznie publiczne dane. RPC wiąże decyzję z próbą rządu, fazą, aktorem sesji oraz identyfikatorem żądania.
- Polityczne decyzje, zdolności i przejścia automatu dzielą blokadę wiersza turnieju. Serwer przydziela karty przez przesunięcie wskaźnika talii pod tą blokadą. Skazania przechowują termin ujawnienia w bazie. Zegar przeglądarki odpowiada za prezentację.
- Telefony pobierają własne karty lub zdolności. Prywatne zapisy nie publikują rewizji, z wyjątkiem skutku, który reguły każą przekształcić od razu w publiczne odrzucenie nominacji. Głosowania udostępniają jedynie zagregowany postęp, a operator widzi również gotowość. Po finale nigdzie nie udostępnia się indywidualnych głosów.
- Boty korzystają z tego samego zapisu decyzji i z prywatnej wiedzy przypisanej do swojej roli. W pokoju testowym administrator wskazuje aktywnego człowieka i może ustawić jego rolę oraz miejsce w kolejce Liderów. Serwer automatycznie rozpoznaje jedynego człowieka. Walidacja działa przy zapisie i starcie, a przydział zachowuje liczebność ról i względną kolejność pozostałych miejsc. Ustawienia są dostępne właścicielowi w projekcji przed startem i są odfiltrowane po zablokowaniu konfiguracji.
- Etap 5.1 wprowadza wersję zasad 2 dla nowych instancji Dyktatora. Wynik trafienia liczy się według wersji instancji przy zapisie ataku. Bonus Agenta jest składową końcowego wyniku i zależy od wersji oraz zwycięskiej frakcji. Poprzednie instancje zachowują zapisane ustawienia, rozliczenie i historyczne projekcje.
- Wersja zasad 3 otwiera głosowanie w transakcji nominacji. Wspólna funkcja uprawnień jest używana przez walidację, agregację głosów, gotowość i boty. Serwer używa skuteczności skazania przy zmianie Lidera, a projekcja publiczna pokazuje status skazania od ogłoszenia.
- Publiczna historia buduje własną projekcję z zatwierdzonych wyników głosowania i ustaw. Karty i działania dołączają dopiero w podsumowaniu. Kolumna `deputy_discarded` zapisuje odrzucenie osobno od uchwalonej pozycji. Wersje 1 i 2 zachowują interpretację zapisanej decyzji i wcześniejszy przebieg finału.
- Po rozstrzygnięciu wynik trafia do księgi z unikalnością po parze gra–uczestnik. Faza `dict_summary` ma pusty termin i nie jest wybierana przez Cron. Właściciel turnieju kończy ją poleceniem `finish_dictator_summary`. Ranking generalny uwzględnia wpisy od fazy klasyfikacji.
- Skrócenie fazy czasowej przez właściciela pokoju testowego zapisuje w zdarzeniu serwerowy powód „Test rozgrywki”, gdy żądanie nie zawiera powodu. Obowiązkowe wybory rządu, kart oraz nagrody zachowują walidację własnej fazy. Awaryjne zamknięcie głosowania i pomijanie faz w pokojach właściwych wymagają podania powodu.
- Wersja 4 liczy użycie Agenta dla identyfikatora uczestnika i numeru rundy pod tą samą blokadą. Blokada Lekarza zapisuje użycie. Zmiana sesji Auth ani kolejna próba rządu nie zwalniają limitu. Widok finału dostaje zbiorcze liczby zapisane przez rozliczenie.

## Środkowy Wyścig i powtórki

- `race_members` i `race_moves` mają RLS w prywatnym schemacie. Unikalność ruchu obejmuje osobno parę zawodnik–runda i parę zawodnik–karta w ramach instancji. Ludzie i boty zapisują decyzje tą samą funkcją. RPC weryfikuje tożsamość oraz ponowienie żądania, a wspólna blokada turnieju chroni ruchy, przejścia i rozliczenia.
- Publiczna projekcja pokazuje zatwierdzenia, pozycje i zmiany netto. Sesja telefonu dostaje własnego sojusznika, karty i historię. Powiadomienia Realtime sygnalizują rewizje, a klienci pobierają właściwą projekcję przez RPC. Po rozstrzygnięciu projekcja udostępnia szczegóły w kolejności faz finału.
- Wersja 2 otwiera rundę w fazie zapisu ruchów, z terminem miękkim i czasem otwarcia dla botów. Instancje wersji 1 zachowują poprzedni harmonogram. Publiczny tor dostaje punkty za aktualną pozycję wynikające z tych samych dokładnych tabel, bez składników tajnych sojuszy. Serwer wyznacza ciekawostki dopiero w odpowiedniej fazie finału. Klasyfikację po piątej rundzie odtwarza z pozycji końcowych i zmian netto szóstej rundy.
- Dzielenie punktów przy remisie używa dokładnych jednostek podzielnych przez wszystkie możliwe liczebności grup. Suma punktów własnych i sojusznika służy wyłącznie do klasyfikacji. Wspólna księga przypisuje punkty rankingowe parze instancja–uczestnik.
- Jeden aktywny moduł na turniej pozostaje ograniczeniem bazy. Kolejne uruchomienia tego samego modułu tworzą niezależne instancje. Lista zakończonych rozgrywek odwołuje się do stabilnego identyfikatora instancji. Serwis historii sprawdza uprawnienia do pokoju i udostępnia podsumowanie ukończonej gry.
- Panel wiąże operacje, rewizje i subskrypcje z aktualnym pokojem. Części zależne od poprzedniego pokoju znikają podczas zmiany wyboru. Dźwięk odliczania korzysta ze wspólnej listy faz obowiązkowych decyzji, także przy nominacji dostępnej w trakcie negocjacji.

## Bunt na Statku

- Harmonogram kapitanów i decyzje leżą w prywatnym schemacie z RLS. RPC `game25_mutiny_decide` weryfikuje fazę i przypisanie, zapisuje decyzję pod blokadą turnieju i obsługuje ponowienie tego samego żądania.
- Do ujawnienia publikuje się ogólny postęp, a telefon dostaje własny zapis i własne karty. Ujawnione wyniki rund przechowują składy, decyzje i udziały. Wspólna księga i Cron rozliczają instancję według tego samego mechanizmu co pozostałe gry.
