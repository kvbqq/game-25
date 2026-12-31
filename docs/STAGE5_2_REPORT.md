# GAME25 | Raport etapu 5.2

## Dyktator w wersji 3

- Telefon pokazuje fazę, czas i decyzję. Rola, sojusznicy i zdolności mają własne przyciski. Wynik śledztwa otwiera okno, które zamyka uczestnik. Historia jest przypisana do uczestnika i wraca po odzyskaniu sesji. Lekarz, Polityk i Agent widzą tylko potwierdzenie zapisu swojej decyzji.
- Lider może od razu zakończyć negocjacje nominacją. Po 00:00 gra czeka na decyzję przy tym samym zegarze. Jeżeli nieogłoszone skazanie zderzy się z nominacją, serwer publikuje skazanie, anuluje nominację i przywraca negocjacje z dodatkowymi 60 sekundami.
- TV pokazuje historię zbiorczą, aktualny rząd i kolejkę od aktualnego Lidera. Ogłoszone skazania są w oddzielnej sekcji. Osobne animacje sygnalizują zmianę Lidera, nominację, wynik rządu, ustawę i skazanie. Wspólne podsumowanie pokazuje wszystkie role i rundy. Na telefonie i w podglądzie administratora można rozwinąć szczegóły zdolności.
- W fazie `dict_summary` zegar nie działa. Zakończenie podsumowania przez administratora przełącza grę na klasyfikację, a Cron wraca z niej do lobby. Księga rozliczeń powstaje przy rozstrzygnięciu, a ranking generalny zaczyna ją uwzględniać od klasyfikacji.

### Porównanie mechaniki

| Uczestnicy | Komplet głosów w 5.1 | Próg w 5.1 | Komplet głosów w 5.2 | Próg w 5.2 |
|---:|---:|---:|---:|---:|
| 12 | 12 | 6 | 10 | 5 |
| 13 | 13 | 7 | 11 | 6 |
| 14 | 14 | 7 | 12 | 6 |
| 15 | 15 | 8 | 13 | 7 |

W nowej wersji Lider i Zastępca są wyłączeni z głosowania nad własnym rządem. Przy 14 uczestnikach 6:6 zatwierdza rząd, a 5:7 go odrzuca. W finałowym wskazaniu wciąż głosują wszyscy i liczą się wyłącznie głosy Demokratów. Obie funkcje rządowe odrzucają wskazaną ustawę, a serwer uchwala jedyną pozostałą. Punktacja ról, talia i przelicznik rankingu pozostały z etapu 5.1. Identyfikatory kart oraz zapisy wersji 1 i 2 zachowują dotychczasowe znaczenie.

### Kolejka skazanych

Odczyt przed wdrożeniem objął pięć zapisanych turniejów testowych. Wśród zapisanych zdarzeń Lidera liczba nominacji po skutecznym skazaniu wyniosła zero. Jedno skuteczne skazanie Bota 12 nie miało odpowiadającego mu późniejszego zdarzenia Lidera. Raport z ręcznej gry pozostaje bez potwierdzenia w dostępnych zapisach. Jednym możliwym źródłem wrażenia był wcześniejszy widok TV, który przedstawiał zamrożoną listę miejsc również po ogłoszeniu skazania. Serwer przy zmianie Lidera bada skuteczność skazania, a publiczna kolejka filtruje uczestników od chwili ogłoszenia. Przy tym samym miejscu kolejki i podwójnym skazaniu test przechodzi kolejno przez oba wykluczenia, utrzymując kolejność pozostałych.

## Symulacja balansu

Lokalne próby po 1000 gier na wariant i profil używają 14 osób, ziarna 25 oraz tych samych losowanych składów i talii co etap 5.1. Profil ostrożny zmienia częstotliwość atakowania. Symulator jest modelem zachowań i używa serwerowej funkcji progu głosowania. Wybór kandydatów, czas zdolności oraz losowa próbka głosu pozostają modelowane w symulatorze.

Każda komórka porównuje etap **5.1 → 5.2**. Odsetek odrzuconych drugich nominacji jest liczony wśród rozegranych drugich głosowań. Skuteczność wskazania jest liczona tylko w grach, które przeszły do wskazania.

| Miara | Standard A | Standard B | Ostrożny A | Ostrożny B |
|---|---:|---:|---:|---:|
| Zwycięstwa Demokratów | 46,1% → 41,6% | 46,3% → 41,3% | 46,1% → 41,6% | 46,3% → 41,3% |
| Zwycięstwa Faszystów | 53,9% → 58,4% | 53,7% → 58,7% | 53,9% → 58,4% | 53,7% → 58,7% |
| Wygrane przez pięć niebieskich ustaw | 39,2% → 33,6% | 39,5% → 33,6% | 39,2% → 33,6% | 39,5% → 33,6% |
| Wygrane przez wskazanie Dyktatora | 6,9% → 8,0% | 6,8% → 7,7% | 6,9% → 8,0% | 6,8% → 7,7% |
| Skuteczne wskazania wśród finałowych głosowań | 11,35% → 12,05% | 11,24% → 11,60% | 11,35% → 12,05% | 11,24% → 11,60% |
| Średnia liczba rund | 7,729 → 7,622 | 7,728 → 7,622 | 7,729 → 7,622 | 7,728 → 7,622 |
| Średnia liczba głosowań | 7,923 → 10,069 | 7,924 → 10,069 | 7,923 → 10,069 | 7,924 → 10,069 |
| Średnia liczba odrzuconych rządów | 0,194 → 2,940 | 0,196 → 2,940 | 0,194 → 2,940 | 0,196 → 2,940 |
| Odrzucone pierwsze nominacje | 2,51% → 32,10% | 2,54% → 32,10% | 2,51% → 32,10% | 2,54% → 32,10% |
| Odrzucone drugie nominacje | 0,00% → 20,15% | 0,00% → 20,15% | 0,00% → 20,15% | 0,00% → 20,15% |
| Średnia liczba losowych ustaw | 0,000 → 0,493 | 0,000 → 0,493 | 0,000 → 0,493 | 0,000 → 0,493 |
| Gry z losową ustawą | 0,0% → 38,5% | 0,0% → 38,5% | 0,0% → 38,5% | 0,0% → 38,5% |
| Jednomyślne głosowania | 2,10% → 0,18% | 2,08% → 0,18% | 2,85% → 0,18% | 2,86% → 0,18% |
| Średnia liczba głosów ZA | 10,227 → 6,500 | 10,222 → 6,500 | 10,259 → 6,500 | 10,255 → 6,500 |
| Średnia liczba głosów PRZECIW | 3,773 → 5,500 | 3,778 → 5,500 | 3,741 → 5,500 | 3,745 → 5,500 |
| Średni wynik Agenta w grze | 1,467 → 1,366 | 1,470 → 1,363 | 0,993 → 0,768 | 0,993 → 0,765 |
| Średni wynik Szaleńca w grze | 1,294 → 1,242 | 1,294 → 1,242 | 0,832 → 0,814 | 0,832 → 0,814 |
| Gry z dodatnim wynikiem Szaleńca | 36,3% → 35,2% | 36,3% → 35,2% | 19,2% → 18,8% | 19,2% → 18,8% |
| Agent samodzielnie pierwszy | 15,0% → 15,4% | 15,1% → 15,4% | 1,6% → 1,2% | 1,6% → 1,2% |
| Agent dzieli pierwsze miejsce | 10,2% → 10,0% | 10,3% → 10,0% | 10,0% → 7,7% | 10,0% → 7,6% |

### Średni wynik rankingowy ról

| Rola | Standard A | Standard B | Ostrożny A | Ostrożny B |
|---|---:|---:|---:|---:|
| Demokrata | 4,886 → 4,724 | 4,893 → 4,713 | 5,048 → 4,911 | 5,056 → 4,900 |
| Detektyw | 4,886 → 4,724 | 4,893 → 4,713 | 5,048 → 4,911 | 5,056 → 4,900 |
| Lekarz | 4,886 → 4,724 | 4,893 → 4,713 | 5,048 → 4,911 | 5,056 → 4,900 |
| Faszysta Polityk | 5,377 → 5,705 | 5,362 → 5,727 | 5,419 → 5,749 | 5,405 → 5,770 |
| Faszysta | 5,377 → 5,705 | 5,362 → 5,727 | 5,419 → 5,749 | 5,405 → 5,770 |
| Dyktator | 5,377 → 5,705 | 5,362 → 5,727 | 5,419 → 5,749 | 5,405 → 5,770 |
| Agent Specjalny | 4,905 → 4,881 | 4,915 → 4,879 | 4,158 → 3,856 | 4,159 → 3,852 |
| Szaleniec | 4,498 → 4,508 | 4,495 → 4,510 | 3,778 → 3,862 | 3,775 → 3,868 |

W analizie kontrolnej ze starymi heurystykami wyłączenie dwóch głosów zmieniło zwycięstwa Demokratów z 46,1% na 45,7% w A i z 46,3% na 46,0% w B. Nowe heurystyki dały 41,6% i 41,3%. Średnio ponad połowa głosujących popiera rząd. Drugi rząd przechodzi w 79,85% przypadków, a 38,5% gier zawiera przynajmniej jedną losową ustawę. Spadek wygranych Demokratów wynika w symulacji głównie z mniejszej liczby zwycięstw przez ustawy, przy nieco skuteczniejszym wskazaniu Dyktatora.

W standardowym B średni ranking Agenta wynosi 4,879, a jego samodzielne zwycięstwo występuje w 15,4% prób. W profilu ostrożnym częstotliwość wynosi 1,2%. Szaleniec zdobył dodatnie punkty w 35,2% standardowych i 18,8% ostrożnych rozgrywek. Jeżeli rozgrywki z ludźmi potwierdzą przesunięcie balansu, można porównać, czy większy wpływ ma zaufanie do kandydatów czy preferencja unikania losowej ustawy. Korekty punktacji i składu frakcji nie były częścią analizy.

```powershell
foreach ($profile in @('standard', 'cautious')) {
  npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5.1 --profile=$profile
  npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5.1 --profile=$profile --exclude-government
  npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5.2 --profile=$profile
}
```

[Pliki symulacji](../test-results/stage-5-2/)

## Ręczna rozgrywka

1. W `C:\Projects\game25` uruchom `npm.cmd run dev`. Otwórz `/admin`, utwórz turniej testowy i użyj odnośnika **Ekran TV**. Dołącz w osobnym profilu przez `/play`. Uzupełnij skład do 14 osób.
2. Rozpocznij turniej i przygotuj **Dyktatora**. Na pierwszą próbę wybierz rolę **Detektyw** lub wylosuj rolę i użyj **Ustaw szybki test**. Włącz dźwięk ikoną głośnika na TV.
3. Na telefonie sprawdź **Twoja rola** oraz dostępną zdolność. Jeśli jesteś Liderem, wybierz Zastępcę od razu. Przy 14 osobach TV pokaże 12 uprawnionych. W zatwierdzonym rządzie porównaj zaznaczoną do odrzucenia kartę z ustawą na TV.
4. Po ujawnieniu Dyktatora zostaw ekran otwarty i zamknij kartę administratora. Wróć do tego samego pokoju, otwórz szczegóły zdolności i użyj **Zakończ podsumowanie**. Na TV i telefonie pojawi się klasyfikacja, po której wróci lobby.

[Instrukcja w README](../README.md#dyktator-z-13-botami)


## Weryfikacja na game25-dev

Migracja `20261203002700_dictator_rounds_and_summary.sql` była jedyną pozycją w podglądzie przed wdrożeniem. Po zastosowaniu historia miała 27 zgodnych wersji, a `npm.cmd run db:plan` zwróciło `Remote database is up to date`. Pięć kolejnych sprawdzonych wywołań aktywnego zadania `game25-automation` co 2 s miało status `succeeded`.

Suma kontrolna 56 wpisów w księdze czterech wcześniej zakończonych instancji pozostała `e9274a26236abe8102bc3d39156f663b`. Oba nowe turnieje testowe dostały po 14 wpisów. Po klasyfikacji automat wyczyścił aktywną grę i wrócił do lobby. Runner ponownie użył 16 już zapisanych sesji gości i utworzył 0 nowych.

| Scenariusz live | Wynik |
|---|---|
| 14 sesji Auth z Mniejszością i Targiem przed Dyktatorem | Pięć rund Dyktatora. Równoczesne ponowienie nominacji i głosu tym samym identyfikatorem. RPC odrzuciło głosy członków rządu. Zatwierdzono remis 6:6. Odtworzono opuszczoną sesję Lidera podczas wyboru karty. Wygrali Demokraci po wskazaniu. Ranking zsumował wszystkie trzy konkurencje. Czas testu około 2,7 min. |
| 1 człowiek i 13 botów | Pięć rund. Serwer przyjął decyzje botów i uczestnika, policzył 12 uprawnionych do głosowania i zakończył głosowanie finałowe. Wygrali Faszyści. Podsumowanie pozostawało bez zegara przez około 127 s przy zamkniętym panelu. Ponowne otwarcie panelu i użycie przycisku uruchomiło klasyfikację. Czas testu około 4,7 min. |

[Metryki Playwright live](../test-results/stage-5-2-live/)

## Zmienione pliki

| Obszar | Pliki |
|---|---|
| Zasady serwera i testy SQL | `supabase/migrations/20261203002700_dictator_rounds_and_summary.sql`, `supabase/dictator.test.ts` |
| Widoki i kontrolki | `src/views/DictatorControls.tsx`, `src/views/EngineAdmin.tsx`, `src/views/PlayView.tsx`, `src/ui/ActionDisclosure.tsx`, `src/ui/DictatorPresentation.tsx`, `src/styles.css` |
| Dźwięk i typy | `src/domain/sound.ts`, `src/domain/sound.test.ts`, `src/ui/TvSound.tsx`, `src/domain/dictator.ts`, `src/domain/engine.ts` |
| Symulator i próby przeglądarkowe | `scripts/simulate-dictator.ts`, `e2e/local-engine.spec.ts`, `e2e/live.spec.ts`, `e2e/live-support.ts` |
| Dokumentacja | `README.md`, `docs/GAME_DESIGN.md`, `docs/UI_DESIGN.md`, `docs/ARCHITECTURE.md`, `docs/TOURNAMENT.md`, `docs/TEST_SCENARIOS.md`, `docs/ROADMAP.md`, ten raport |

## Weryfikacja lokalna i artefakty

- `npm.cmd run check` zaliczyło ESLint, 82 testy Vitest i kompilację Vite. Osobne `npm.cmd run typecheck` oraz `git -c core.safecrlf=false diff --check` zakończyły się poprawnie.
- Playwright zaliczył sześć podstawowych prób widoków i dwa lokalne scenariusze Dyktatora. Próba historycznej wersji odtworzyła głosowanie, odzyskanie kart i finał. Próba 5.2 objęła wczesną nominację, utraconą odpowiedź RPC Detektywa, odczyt śledztwa po przeładowaniu, wykluczenie z głosu, odrzucanie ustaw w telefonie, skazanie i ręczne zamknięcie podsumowania.
- W Chromium sprawdzono przyciski decyzji na ekranach 360, 390 i 430 px. Plansza i finał mieszczą dziewięć rund oraz 15 długich nazw w 1280 × 720 i 1920 × 1080. Pierwszy pomiar 720p z długimi nazwami wykazał przepełnienie. Zmieniono układ nazw i nagłówka i powtórzono próbę. Maksymalny zestaw danych planszy jest kontrolowaną próbą interfejsu. Pełne rozgrywki live opisano w poprzedniej sekcji.
- Web Audio w Chromium zarejestrowało sygnał skandalu około 740 Hz z amplitudą powyżej 0,24 oraz czerwonej ustawy około 220 Hz z amplitudą powyżej 0,10. W pierwszej próbie czerwonej ustawy sztuczne zdarzenie widoczności aktywowało zabezpieczenie przed powtórnym odegraniem. Końcowy pomiar odbył się przez normalny odczyt stanu TV. Zrzuty obu ustaw i losowej ustawy uzupełnia nagranie przebiegu.

Zapisano 24 zrzuty etapu 5.2, w tym planszę i finał w obu rozmiarach. Nagranie pokazuje m.in. prezentację Lidera, nominację, zatwierdzenie rządu, obrót karty i skandal. W nagraniu Playwright widać animacje, a pomiary sygnału pochodzą z osobnej sondy Web Audio.

- [Zrzuty etapu 5.2](../test-results/stage-5-2-browser/local-engine-Dyktator-5-2--ac38e-zdarzenia-TV-i-ręczny-finał/zrzuty/)
- [Nagranie TV](../test-results/stage-5-2-browser/local-engine-Dyktator-5-2--ac38e-zdarzenia-TV-i-ręczny-finał/nagrania/page@ec13d5869a217f4501ccec37db351d26.webm)

### Ograniczenia

Czytelność z odległości kilku metrów, ustawienia dźwięku fizycznego telewizora, blokady autoplay w jego przeglądarce oraz obsługa dotykiem na docelowych telefonach pozostają do sprawdzenia na sprzęcie. Przebiegi live wykorzystały kontrolowane scenariusze do pewnego przejścia przez wszystkie główne fazy. Balans domyślnych strategii opisują cztery lokalne serie symulacji.
