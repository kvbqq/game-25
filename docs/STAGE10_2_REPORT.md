# GAME25 · 15.12.2026 · blokady i finał

## Diagnoza i poprawka

Poprzedni raport odnotował kolejkę na wierszu turnieju. Każdy odczyt `game25_player_snapshot` brał na nim `FOR UPDATE`, także przy `p_touch=false`. Powiadomienia po głosach powodowały serię odczytów konkurujących z zapisami i automatem. To wyjaśnia narastanie kolejki. Pierwsze historyczne timeouty poprzedziły zarejestrowane oczekiwania, więc nie da się przypisać wszystkich jednej przyczynie.

Migracja `20261203003700_player_heartbeat.sql` usuwa tę blokadę. Telefon w `PlayView.tsx` zgłasza obecność najczęściej co 15 s, pozostałe odczyty są bez zapisu. SQL aktualizuje tylko własny wiersz po co najmniej 12 s, sprawdza sesję i poprzedni znacznik czasu. Powrót po wygaśnięciu obecności podbija rewizję. Decyzje zachowały dotychczasowe blokady. Na game25-dev po wdrożeniu historia jest zgodna, plan pusty.

## Sprawdzenie

- `npx.cmd vitest run supabase/lobby.test.ts` przeszedł 11/11, w tym odczyt bez przywracania obecności, powrót i odwołanie sesji. Lint, typecheck oraz build przeszły.
- `e2e/live-support.ts` i `e2e/audit-live*` zapisują błędy i ponowienia RPC z czasem UTC, długością próby, HTTP i SQLSTATE bez treści decyzji. Po błędzie Dyktatora test sprawdza stan sesji przed zamknięciem pokoju.
- Lokalny klient i zdalny Supabase, tryb `GAME25_DICTATOR_SYNC=1` w audycie zwykłym. 14 kontrolerów, TV i panel. W drugiej rundzie 12 równoczesnych głosów odrzuciło pierwszy skład 0 do 12. W kolejnej turze po przerwaniu żądania przed zapisem odświeżony telefon pozwolił zagłosować ponownie. Po utracie odpowiedzi po zapisie drugi telefon po odświeżeniu pokazał potwierdzenie. Automat rozstrzygnął głosowanie 12 do 0. Zero błędów RPC w odpowiedziach i HTTP 429. W pięciominutowym oknie logów brak 57014 i długich oczekiwań, Cron 142/142 bez błędu, maks. 296 ms. Próbkowanie nie wskazało blokującej transakcji. Krótkie oczekiwania mogły wypaść między próbkami.

## Dźwięk

Pięć lokalnych plików `public/audio/finale*.mp3` łączy własną syntezę stereo z próbkami CC0 Brian MacIntosh ([Metal Impact Sounds](https://opengameart.org/content/metal-impact-sounds), thud2 i clink1) i artisticdude ([Swishes Sound Pack](https://lpc.opengameart.org/content/swishes-sound-pack), swish-2 i swish-9). Narastające impulsy, szkliste akcenty miejsc i szeroki akord zwycięzcy zastąpiły dawne efekty z etapu 9. Podkład i animacje pozostały bez zmian. Test Playwright „TV miksuje” potwierdził kolejność, ciszę przed zwycięzcą (szczyt 0) i sygnał zwycięstwa (0,642). Bez odsłuchu na fizycznym TV.

Vercel `dpl_CKNEEHp6vR6tnBoV4ScEBsKU7C7D` na [game25-peach.vercel.app](https://game25-peach.vercel.app). Wszystkie pięć sum SHA-256 zgodne. `.vercelignore` wyklucza m.in. pliki środowiska i lokalne wyniki testów.

## Odbiór i druga poprawka

Jedyny pełny przebieg na Vercelu z 14 kontrolerami po 03700 przerwano w Dyktatorze. Mniejszość i Targ przeszły kontrolę punktów i rankingu. Trzy operacje głosowania wyczerpały po trzy próby po 10 s bez HTTP. Nie udało się potwierdzić stanu sesji. Logi zawierały 3 wpisy 57014 i jedno długie oczekiwanie. W kolejnym oknie aktywne transakcje odczytu silnika miały do 23 s bez widocznego oczekiwania na blokadę. Cron miał 3 błędy i sam wznowił działanie. Brak dowodu wyczerpania puli lub CPU. Liczniki odczytów bloków z dysku badanych RPC nie wzrosły. Nie było bezpośredniej telemetrii CPU.

Każda projekcja Dyktatora odtwarzała również pełny poprzedni Targ wraz z klasyfikacją. Wdrożona migracja `20261203003800_active_projection.sql` ogranicza `lastCompleted` do okresu bez bieżącej gry. Indeks historii i RPC historii pozostają dostępne. Test `npx.cmd vitest run supabase/market.test.ts -t "czeka po"` potwierdził zgodność miejsc w historii. Stan migracji zgodny, plan pusty.

Po 03800 wykonano wyłącznie próbę Targ → Dyktator na Vercelu (`GAME25_HOSTED_E2E=1`, `GAME25_AUDIT_LIVE=1`, `GAME25_DICTATOR_SYNC=after-market`, skonfigurowane sesje, `npm.cmd run test:e2e -- --grep "zwykły"`). 14 kontrolerów, wynik Targu zgodny, obie nominacje rundy 2 i oba scenariusze awarii zaliczone. Zero 57014, HTTP 429 i błędnych odpowiedzi RPC. Cron 86 uruchomień, zero błędów. Różnice liczników pg_stat_statements dały średnio 33,2 ms dla 41 decyzji Dyktatora i 16,8 ms dla 307 odczytów silnika w końcowym oknie. To czasy SQL, bez sieci.

Pełny odbiór pozostaje otwarty. Próba po poprawce nie objęła dalszych rund, Wyścigu, Buntu ani finału. Nie potwierdza wyeliminowania 57014 przy dłuższym obciążeniu. Przy kolejnym odbiorze zestawić czas UTC ewentualnego spowolnienia z CPU i wykorzystaniem puli w panelu Supabase.
