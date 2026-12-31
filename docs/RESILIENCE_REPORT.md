# GAME25 | Raport odporności Mniejszości

## Testy lokalne

Lokalne próby korzystały z PostgreSQL w PGlite i z trzech oddzielnych kontekstów Chromium. Przeglądarka korzystała z tego samego SQL przez izolowany transport testowy. Zadanie automatu wywoływał proces testowy poza przeglądarką. Symulator rozegrał rundę próbną i pięć rund właściwych dla 14 sesji oraz porównał wyniki z oczekiwanymi.

Wynik końcowy to 45 zaliczonych testów Vitest i 13 zaliczonych testów Playwright, w tym 7 scenariuszy z lokalnym serwerem gry. Lint, kontrola typów, build i symulator zakończyły się powodzeniem.

| Scenariusz | Oczekiwane zachowanie | Zaobserwowane zachowanie |
|---|---|---|
| Utrata sieci w lobby, negocjacjach i przed głosowaniem | Telefon zachowuje sesję, pokazuje krótki komunikat i blokuje głosowanie do synchronizacji. | Po powrocie telefon pokazał aktualne zasady lub głosowanie. Wybrany kolor nie został wysłany podczas rozłączenia. |
| Przerwanie wysyłania przed zapisem | Telefon nie potwierdza głosu. W nadal otwartej rundzie można ponowić próbę. | Serwer zwrócił `yourVoted: false`. Przycisk ponownie przyjął decyzję po synchronizacji. |
| Przerwanie odpowiedzi po zapisie i wieloklik | Głos pozostaje zapisany raz. Potwierdzenie pojawia się dopiero po odczycie stanu. | Symulowany wieloklik nie wysłał drugiego aktywnego żądania. Po ponownym połączeniu pierwsza karta i druga karta pokazały ten sam, potwierdzony głos. |
| Wolna odpowiedź, spóźniona odpowiedź i powtórzenie starej projekcji | Po zmianie rundy obowiązuje najnowsza wersja stanu i termin serwera. | Powrót pokazał drugą rundę i biegnący zegar. Formularz wymagał nowego wyboru. Nie wysłał decyzji z pierwszej rundy. |
| Ustawienia, odświeżenia, uśpienie karty i ponowne otwarcie | Modal nie zatrzymuje czasu. Widoki odzyskują fazę i tożsamość z serwera. | Przetestowano odświeżenia zasad, negocjacji, głosowania, zamkniętego głosowania ręcznego i wyników, zamrożenie Chromium przez CDP oraz nowy kontekst z zachowaną sesją. Zegar zmienił się przy otwartych ustawieniach. Po ponownym otwarciu widoczny był właściwy wiersz uczestnika. |
| Przeniesienie dostępu i równoczesne żądania dwóch sesji | Nowa sesja zachowuje wcześniej oddany głos. Stara traci prawo do zapisu i odczytu kodu. | Stara sesja otrzymała odmowę. Powtórzenie tego samego głosu z nowej sesji nie dodało drugiego wpisu. Zmiana koloru została odrzucona. |
| Rozłączenie administratora, TV i uczestnika, zamknięcie panelu | Serwer pracuje bez klientów, a po ich powrocie widoki pobierają aktualną fazę. | Trzy odłączone widoki wróciły do nowej fazy. Po zamknięciu panelu automat przeprowadził pełne pięć rund. Sprawdzono podium w składach 1 + 11 oraz 1 + 13. |
| Krótsze i długie przerwy w wykonaniu automatu | Krótka przerwa kończy najwyżej jedną fazę na przebieg. Długie opóźnienie decyzji wstrzymuje tę samą fazę. | Po wymuszonej wielogodzinnej przerwie w oknach decyzji automat zapisał pauzę z pełnym czasem. Zachował numer rundy i oddany głos. Po wznowieniu przyjął brakującą decyzję. |
| Pauza na granicy terminu i ponawianie pracy automatu | Wynik zależy od kolejności zdobycia blokady. Nieaktualne polecenie administratora zostaje odrzucone. | Pauza wykonana pierwsza zachowała 0 ms. Po wznowieniu automat ujawnił rundę raz. Polecenie pauzy o starej wersji zostało odrzucone po wcześniejszym przejściu automatu. |
| Błąd w trakcie ujawnienia i po rozpoczęciu zapisu rankingu | Zmiany pokoju są wycofane. Diagnoza podaje kod błędu bez prywatnych danych. Ponowienie rozlicza raz. | Awaria ujawnienia pozostawiła tajną decyzję w bazie bez opublikowanego wyniku. Awaria zapisu księgi pozostawiła 0 wpisów tej gry. Po usunięciu przyczyny powstało dokładnie 14 wpisów. Diagnostyka zwróciła wyłącznie kod SQLSTATE i czas. |
| Pełna gra 14 lokalnych sesji | Równoczesne żądania, brakujące głosy i głos przy końcu okna nie naruszają wyniku. | Sprawdzono pięć rund, równoczesne zgłoszenia, dwóch rozłączonych uczestników, brakujące głosy, przyjęcie decyzji w ostatniej sekundzie oraz odrzucenie po terminie. Zwycięzca uzyskał oczekiwane 20 punktów gry i 10,0 w rankingu. |
| Ranking i postęp na telefonie oraz TV | Telefon po dołączeniu pokazuje postęp i wyróżnienie „Ty”. Ranking wraca po prezentacji klasyfikacji gry. | Telefon nie pokazywał rankingu po ujawnieniu pojedynczej rundy. W klasyfikacji gry wyróżnił własny wiersz. Po powrocie do lobby pokazał jeden rozliczony wynik i postęp 1/5 także po ponownym otwarciu. |

## Naprawione problemy

- Telefon pokazywał ogólny ranking podczas ujawniania rundy i wracał do technicznej karty uczestnika w lobby. Teraz lobby pokazuje postęp, oczekiwanie i ranking, a konkurencja własne wyniki. Ustawienia otwierają się w dolnym oknie modalnym.
- Po utracie sieci wcześniejszy odczyt mógł zamienić nowszy stan. Widoki anulują odczyt po zmianie połączenia i wznowieniu strony. Silnik odrzuca też projekcje ze starszą wersją lub powtórzonym czasem serwera.
- Po utracie odpowiedzi klient nie rozróżniał pewnego zapisu od nieudanej próby. Komunikat o zapisanym głosie zależy od `yourVoted` w aktualnym odczycie serwera.
- Po dużym opóźnieniu automat mógł zamknąć okno decyzji bez czasu na powrót. Gdy minie co najmniej 30 sekund po terminie negocjacji albo głosowania, serwer zatrzymuje tę fazę. Wznowienie przez administratora daje jej pełny czas. Ten próg uwzględnia zwykłe opóźnienia harmonogramu i chroni okazję do udziału po dłuższej awarii. Odłączenie samych klientów nie uruchamia pauzy.
- Administrator nie miał podglądu nieudanej pracy automatu dla własnego pokoju. Diagnostyka w opcjach zaawansowanych pokazuje ostatni poprawny przebieg, ostatni kod błędu, fazę, termin i liczniki połączeń.

## Zdalny Supabase

- W `game25-dev` zastosowano migrację `20261203001400_recovery_and_diagnostics.sql`. Historia zawiera 14 zgodnych wersji. Końcowy dry-run zwrócił `Remote database is up to date.`.
- `game25-automation` był aktywny z harmonogramem co 2 sekundy. Ostatnie wykonanie miało status `succeeded`, a zapis ostatniego poprawnego przebiegu był młodszy niż 3 sekundy w chwili odczytu. Próba w transakcji tylko do odczytu potwierdziła diagnostykę na 6 pokojach właściciela. PostgREST zwrócił 401 dla obu nowych RPC wywołanych bez sesji.
- Pełna próba przez Auth i Realtime z 14 osobami na zdalnym Supabase oraz zdalna runda z botami wymagają osobnego logowania administratora testowego. W środowisku roboczym brakowało jego danych logowania i skonfigurowanego adresu HTTP w sieci lokalnej dla Playwright. Logowanie CLI wystarczało do kontroli bazy. Nie tworzono anonimowych kont podczas zdalnej weryfikacji. Scenariusz pięciu rund live jest przygotowany w `e2e/live.spec.ts`. W pojedynczym uruchomieniu korzysta z 14 sesji we wszystkich rundach. [Limity Supabase Auth](https://supabase.com/docs/guides/auth/rate-limits)

## Urządzenia fizyczne i pozostałe ograniczenia

- Chromium symulował offline, wolną odpowiedź i zamrożenie karty. Pozostaje próba na fizycznych Androidzie i iPhonie podczas przełączania aplikacji, blokowania ekranu na kilka minut, przechodzenia z Wi‑Fi na dane komórkowe oraz pełna próba z telewizorem na sieci wydarzenia.
- Lokalne równoległe żądania przechodzą przez transport PGlite. Weryfikacja rzeczywistej rywalizacji oddzielnych połączeń PostgreSQL i 14 sesji Realtime wymaga próby live.
- Zegar telefonu szacuje przesunięcie zegara na podstawie odpowiedzi serwera. Przy bardzo asymetrycznych opóźnieniach może się chwilowo różnić od terminu w bazie. Przyjęcie lub odrzucenie głosu rozstrzyga serwer.
- Usterki ujawniania i księgowania wymuszono wyłącznie lokalnie. Podczas niedostępności całego projektu Cron nie może wykonać kroku. Po wznowieniu projektu stosuje politykę odzyskiwania opisaną powyżej.

## Zakres zmian w repozytorium

- Widoki i wygląd. `PlayView.tsx`, `PlayerSettings.tsx`, `MinorityBallot.tsx`, `DisplayView.tsx`, `AdminRoom.tsx`, `AutomationDiagnostics.tsx`, `TournamentGame.tsx`, `src/styles.css` i `src/config/app.ts`.
- Stan i Supabase. `src/data/lobby-api.ts`, `src/data/lobby-hooks.ts`, `src/data/engine-hooks.ts`, `src/domain/engine.ts` i migracja `20261203001400_recovery_and_diagnostics.sql`.
- Testy. `supabase/automation.test.ts`, `e2e/local-engine.spec.ts`, `e2e/live.spec.ts` i `eslint.config.js`.
- Dokumentacja. `AGENTS.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/TOURNAMENT.md`, `docs/UI_DESIGN.md`, `docs/TEST_SCENARIOS.md`, `docs/ROADMAP.md` oraz ten raport.

Do ręcznej próby z telefonem uruchom `npm.cmd run dev -- --host 0.0.0.0 --strictPort`. Ustaw adres LAN według README, otwórz testowy pokój z 13 botami i połącz trzy widoki przed startem.
