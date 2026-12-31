> **Aktualny wynik z 15.12.2026 — odbiór zaliczony na Small po migracji 039.** [Raport końcowy i wyniki](acceptance-2026-12-15/README.md). Poniżej pozostaje zapis wcześniejszej próby na Nano.

# GAME25 · odbiór 15.12.2026

**Niezaliczony.** Jeden przebieg na [Vercelu](https://game25-peach.vercel.app), bez ponownego startu. Badane wdrożenie `dpl_CKNEEHp6vR6tnBoV4ScEBsKU7C7D`, pakiet 0.1.0, `index-DU-oBm9T.js`, migracje do 038. 14 niezależnych kontrolerów Chromium, panel i TV. Decyzje wysyłano przez RPC z sesji kontrolerów. 16 połączeń Realtime w szczycie, 5776 odebranych ramek, zero HTTP 429.

| Konkurencja | Wynik |
|---|---|
| Mniejszość | 5 rund. Punkty i ranking zgodne z niezależnym przeliczeniem. |
| Targ | 5 rund. Punkty i ranking zgodne. |
| Dyktator | 9 rund. Indywidualne wyniki, miejsca i punkty zgodne. Odczyt przed kontrolą rankingu generalnego nie powiódł się. |
| Środkowy Wyścig, Bunt na Statku, wielki finał | Nie przetestowano. |

### Dziennik UTC i diagnoza

- 00:17:28–00:25:10. PostgREST zgłosił 4 wpisy 57014. PostgreSQL zarejestrował 4 timeouty i 2 wpisy dotyczące oczekiwania na blokady. Nie sumujemy tych samych zdarzeń z dwóch źródeł. Ostatni 57014 o 00:24:56,567. Cron miał 172 udane wykonania i 1 błąd o 00:24:17,629. Wrócił do działania.
- Trzy decyzje Dyktatora po dwóch próbach bez odpowiedzi uzyskały HTTP 200 w trzeciej próbie (starty 00:22:38,971, 00:22:42,745 i 00:22:45,887). Test kontynuował grę.
- Po rozliczeniu `game25_engine_snapshot: transport` w `e2e/live-support.ts:117` podczas oczekiwania na lobby w `e2e/audit-live.ts:114`. Po trzech próbach po 10 s wyjątek przerwał oczekiwanie. Procedura kończąca test zamknęła pokój. Kontrola SQL potwierdziła `finished`, trzy gry `completed`, w każdej 14 wpisów księgi dla 14 różnych graczy. Brak dowodu, że ten konkretny odczyt wywołał 57014.
- Lokalny dziennik Playwright w `test-results/final-acceptance-38/**/przebieg-czesciowy.json`. Przerwane przez przeglądarkę odczyty ERR_ABORTED nie są licznikiem błędów SQL.

### Proponowana naprawa

W teście obsłużyć przejściową niedostępność odczytu wewnątrz oczekiwania na lobby. Sprawdzić stan przez sesję TV i po odzyskaniu łączności porównać ranking przed dalszą grą. Po wyczerpaniu limitu zachować pokój do wznowienia. Dla bazy sprawdzić koszt projekcji zakończonego Dyktatora podczas powrotu do lobby i blokujące transakcje w tym samym oknie. Konkretnego źródła spowolnienia nie potwierdzono.

### Diagnostyka po odbiorze · 15.12.2026

- UTC według logów i zdarzeń silnika. Oczekiwania 00:22:29 i 00:22:32, pierwszy timeout 00:22:33, zakończenie podsumowania 00:24:01, automatyczny powrót 00:24:29, trzy timeouty 00:24:55. Odczyty lobby nie wyjaśniają pierwszego timeoutu.
- W zamkniętym pokoju wykonano po 6 sekwencyjnych odczytów jako administrator. Przyrosty pg_stat_statements dały średnio 12,96 ms na game25_engine_snapshot i 6,61 ms na osobne game25_game_history. To różne RPC, pomiar poza szczytem. Pole lastCompleted zajęło 14 180 z 15 946 bajtów JSON. Migracja 038 pomija je tylko podczas gry. W lobby każdy odczyt ponownie buduje historię i liczy dict_scores. Propozycja do osobnego wdrożenia po testach kontraktu RPC — zwracać null w lastCompleted także w lobby i pozostawić historię na żądanie. Aplikacja nie używa tego pola, część testów SQL go oczekuje.
- 4703 żądania przeglądarek i 846 operacji SDK w około 456 s to orientacyjnie 12,2/s. SDK nie liczy każdej ponowionej próby. Przy stabilnym Realtime bez akcji 16 widoków odświeżających silnik co 8 s i dane pokoju co 15 s daje około 3,1/s plus dodatkowe odczyty panelu. Więcej czasu na decyzje zmniejsza średnią częstotliwość zmian, lecz nie usuwa szczytów.
- Zmiana wyłącznie w e2e/audit-recovery.ts i e2e/audit-live*. Po wyczerpaniu prób odczytu administratora test sprawdza lobby przez TV w oknie 120 s, a następnie weryfikuje ranking. Niepowodzenie testu pozostawia pokój. Po zakończeniu procesu nie ma automatycznego odtworzenia stanu skryptu. Pięć lokalnych sprawdzeń na atrapach, typecheck i lint zmienionych plików zaliczone. Bez nowego turnieju i wdrożeń.
