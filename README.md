# Plan czytania Biblii

Grupowy, długoterminowy plan czytania Biblii. Każda osoba śledzi własny
postęp, zaznacza fragmenty oddzielnie i widzi zaległość lub wyprzedzenie.

## Statystyki użycia

PostHog jest włączony wyłącznie na `plan-czytania.netlify.app`, w kontekście
wdrożenia `production`. Publiczny token projektu `VITE_POSTHOG_PROJECT_TOKEN`
i host `VITE_POSTHOG_HOST` są zmiennymi środowiskowymi Netlify, tylko dla
produkcyjnych buildów. Lokalnie można użyć ignorowanego `.env.local`.
Usunięcie tokenu wyłącza integrację przy kolejnym buildzie.
Develop, podglądy wdrożeń i przeglądarki automatycznych testów nie wysyłają danych.

Zbierane są wejścia (`$pageview`), otwarcia planu (`plan_opened`), potwierdzone zmiany
postępu (`reading_progress_saved`, `completed: true/false`) i ukończenia oryginalnego
dnia (`reading_day_completed`). Otwarcie liczymy raz na plan i wersję w pamięci
załadowanej strony, również przy podwójnych efektach React StrictMode. Przeładowanie
strony jest kolejnym otwarciem. Postęp liczymy dopiero po udanym zapisie konkretnej
operacji tego urządzenia; nie przy zmianie optymistycznej, błędzie, odświeżeniu ani
ponownym zapisie tej samej wartości.

Zdarzenia planu mają wyłącznie: osobne losowe `plan_id`, `plan_version` (początkowo 0),
`plan_template` (`mcheyne_365`, `custom_csv`, `unknown`) i `analytics_schema: 2`.
Zapis/ukończenie dodaje `day_number`, a zapis również `completed`. Typ podstawowy
rozpoznajemy po całym harmonogramie czytań, bez dat, nazw plików i deklaracji klienta.
Starsze plany bez metadanych mają typ `unknown`; ich losowe ID zapisujemy jednorazowo
w `analytics-plan-v1/<groupId>` w magazynie grup, bez nadpisywania danych planu.
Podmiana/przywrócenie zachowuje ID, zmienia wersję i aktualizuje typ planu.
Przywrócenie zachowuje typ ze snapshotu, a dla starego snapshotu używa `unknown`.
Brak dostępu do starszych metadanych analitycznych nie blokuje odczytu ani zapisu.
Syntetyczne grupy testów mają dodatkowo `analyticsDisabled: true` w odpowiedzi API.

**Aktywny plan 7/30 dni** to unikalne `plan_id` z co najmniej jednym
`reading_progress_saved` z `completed: true` w tym okresie. Otwarcia i cofnięcia nie
aktywują planu. To aktywność planów, nie unikalne osoby ani procent ukończenia.
Częściowa porcja nadrabiania nie musi odpowiadać całemu oryginalnemu dniowi.
Ponowne ukończenie odznaczonego dnia jest kolejnym zdarzeniem. Liczymy działania,
nie unikalne ukończone dni. Starszych zdarzeń bez `plan_id` nie przypisujemy wstecz.

Nie wysyłamy nazw grup i osób, identyfikatorów dostępu aplikacji ani uczestników,
treści czytań, nazw plików, tokenów dostępu do grup, parametrów URL ani referrerów.
Losowe `plan_id` jest trwałym pseudonimem planu, nie poświadczeniem dostępu.
PostHog używa identyfikatorów użytkownika tylko w pamięci strony; nie ustawiamy
cookies ani trwałej tożsamości użytkownika. Liczba odwiedzających nie oznacza
unikalnych osób powracających po przeładowaniu. Autocapture, nagrywanie sesji,
profile osób i flagi są wyłączone. Blokada skryptu lub brak
sieci nie blokują aplikacji; brakujących zdarzeń nie odtwarzamy.

Instrukcja SDK: https://posthog.com/docs/libraries/react

### Analityka grupy

Administrator planu otwiera **Grupa → Analityka**. Aktywność za 7 lub 30 dni liczymy
na podstawie daty zapisu fragmentów nadal oznaczonych jako przeczytane. Średni
postęp obejmuje wszystkich aktualnych uczestników i wszystkie fragmenty bieżącego planu.

`group_analytics_used` rejestruje otwarcie widoku i objaśnień oraz wybór okresu,
kategorii tempa lub słupka. Poza metadanymi planu wysyła wyłącznie dozwolone wartości
`action` i `option`. Wybór słupka nie wysyła daty ani liczby zapisów.

### Śledzenie błędów

PostHog Error Tracking odbiera `$exception` dla błędów JavaScript (`error`),
nieobsłużonych Promise (`unhandledrejection`) oraz błędów React 19
(`onUncaughtError`, `onCaughtError`, `onRecoverableError`). Nasłuchiwanie zaczyna się
przed asynchronicznym załadowaniem SDK. Kolejka obejmuje do 20 wczesnych błędów;
ten sam obiekt błędu raportujemy raz na załadowaną stronę. Błędy obsłużone lokalnym
`catch`, w tym błędy API pokazane w interfejsie, nie są automatycznie raportowane.
Działają te same ograniczenia środowiska produkcyjnego i wykluczenie testów co dla
metryk. Nie włączamy przechwytywania `console.error`, nagrywania sesji ani zdalnego
ładowania rozszerzeń SDK. Własne nasłuchiwanie wywołuje `captureException`, dlatego
SDK `capture_exceptions` pozostaje wyłączone, aby nie powielać zdarzeń.

Wysyłamy typ błędu, stałą bezpieczną diagnozę (pozostałe komunikaty zastępujemy
`Exception message redacted`), źródło zgłoszenia oraz SHA wdrożenia jako `app_release`.
Stos zawiera tylko ścieżki plików `/assets/*.js` z domeny aplikacji oraz numer linii
i kolumny. Usuwamy parametry URL, fragmenty adresów, nazwy funkcji, kontekst kodu,
zmienne, dodatkowe właściwości błędu, kroki poprzedzające błąd i dane uczestników.
Są to pozycje w skompilowanych plikach: nie skonfigurowano jeszcze wysyłki sourcemap
(do niej potrzebny jest osobny klucz CLI z uprawnieniami do error trackingu).
SDK lub raportowanie błędu nie mogą blokować czytania ani zapisu postępu.

Dokumentacja: https://posthog.com/docs/error-tracking/capture

## Funkcje

- import własnego planu z CSV;
- harmonogram codzienny, od poniedziałku do piątku albo we własne dni;
- osobne checkboxy dla każdego fragmentu danego dnia;
- procent całego planu; osobno zaległości do wczoraj, plan grupy na dziś i czytanie z wyprzedzeniem;
- przełączanie dni strzałkami i paskiem dat;
- data startu i automatycznie wyliczana data końca planu;
- prosty wykres postępu oraz porównanie postępu osób w grupie;
- jasny i ciemny motyw zapamiętywany w przeglądarce;
- prywatne linki zaproszeń dla kolejnych osób;
- trwały zapis danych w Netlify Blobs;
- lokalny tryb demonstracyjny oparty o `localStorage`.
- instalowalna aplikacja PWA z cache’owaną powłoką interfejsu i obsługą offline.
- osobiste powiadomienia push o dzisiejszym czytaniu z wyborem godziny.

## Codzienne czytanie

Ekran **Dzisiaj** zaczyna się od konkretnej porcji oraz licznika ukończonych
fragmentów. Jeśli kontynuujesz zaległy dzień, widzisz jego numer i pierwotną
datę w harmonogramie grupy. Po zaznaczeniu całej porcji dostajesz komunikat
**Dzisiejsza porcja gotowa**; dalsze czytanie jest opcjonalne. Ukończona porcja
pozostaje na tym urządzeniu po przeładowaniu strony. Nowa data rozpoczyna
wybór kolejnej porcji. Pasek dat służy do przeglądania pozostałych dni.

Mniejszy podgląd pod czytaniem rozdziela procent całego planu, nieukończone dni
sprzed dzisiejszej daty, wykonanie fragmentów zaplanowanych na dziś oraz
przeczytane przyszłe fragmenty. Wyprzedzenie nie odejmuje wcześniejszych zaległości.
Przed startem, w dniu wolnym i po ukończeniu planu ekran pokazuje właściwy stan
oraz możliwość przejrzenia czytania.

Przy ponad dwóch zaległych dniach możesz włączyć **Plan nadrabiania**.
Przed włączeniem widzisz zasadę: zwykła porcja oraz jeden dodatkowy rozdział
dziennie, bez zmiany wspólnego planu. Rozwijany podgląd pokazuje trzy najbliższe
porcje i szacowaną datę nadrobienia przy regularnym czytaniu.
Przeglądanie przyszłych porcji nie zapisuje postępu. Dopiero **Zaznacz czytanie
z wyprzedzeniem** udostępnia checkboxy; zaznaczasz faktycznie wykonane fragmenty.

## Przypomnienia o czytaniu

W **Ustawienia → Przypomnienia** widzisz tylko aktualny krok.
Na iPhonie i iPadzie przed instalacją zobaczysz prośbę o dodanie aplikacji do
ekranu głównego i rozwijaną instrukcję. Godzina i zgoda pojawią się dopiero
po otwarciu aplikacji z ikony. Przy zablokowanej zgodzie widzisz tylko pomoc
w jej przywróceniu i przycisk ponownego sprawdzenia. Na komputerze możesz
od razu wybrać godzinę, bez instalacji aplikacji.
Godzina jest liczona w zapisanej strefie czasowej urządzenia, z uwzględnieniem
czasu letniego/zimowego. Na drugim urządzeniu włącz przypomnienia osobno.
Po włączeniu możesz rozwinąć zmianę godziny albo wyłączyć przypomnienia.
Narzędzia testowe są schowane w rozwijanej sekcji tylko poza produkcją;
produkcyjny build i konfiguracja produkcyjna wykluczają przycisk testu.

Na iOS/iPadOS 16.4+ dodaj aplikację do ekranu początkowego i otwórz z ikony.
Powiadomienia wymagają HTTPS, obsługi Web Push i zgody przeglądarki.
System urządzenia może opóźnić lub wyciszyć powiadomienie.

Funkcja `reading-reminders` sprawdza przypomnienia co minutę. Wysyła wyłącznie
nieukończone fragmenty przypisane do dzisiejszej daty w oryginalnym planie;
lokalne części rozdziałów z trybu nadrabiania nie są synchronizowane z serwerem.
Dni wolne i ukończone dzisiejsze czytanie są pomijane. Jedno urządzenie otrzymuje
najwyżej jedno automatyczne przypomnienie dziennie. Wysyłka ma 15-minutowe okno
ponowienia, a wygasłe subskrypcje są usuwane. Wylogowanie wyłącza przypomnienie
na bieżącym urządzeniu, jeśli serwer jest dostępny.

Netlify uruchamia cron wyłącznie na opublikowanym deployu produkcyjnym.
Na `develop` i preview można sprawdzać zapis ustawień i ręczny test push;
subskrypcje z tych środowisk są wyłączone z produkcyjnego harmonogramu.

Konfiguracja Netlify (scope **Functions**, poza repozytorium):

- `READING_PUSH_VAPID_PUBLIC_KEY` — publiczny klucz VAPID;
- `READING_PUSH_VAPID_PRIVATE_KEY` — tajny klucz VAPID z tej samej pary.

Parę wygeneruj jednorazowo przez `web-push.generateVAPIDKeys()` i zachowaj
między wdrożeniami. Jej zmiana wymaga ponownego włączenia subskrypcji.
Subskrypcje i osobiste ustawienia są przechowywane w prywatnym Netlify Blobs,
osobno od publicznych danych grupy.

## Format CSV

Najprostszy wariant:

```csv
Dzień;Stary Testament;Nowy Testament;Psalm
Początek;Rdz 1–3;Mt 1;Ps 1
Obietnica;Rdz 4–6;Mt 2;Ps 2
```

Obsługiwane są separatory `;`, `,` oraz tabulator. Kolumny `Data/Date` i
`Tytuł/Dzień/Title` są rozpoznawane automatycznie. Każda pozostała niepusta
kolumna staje się osobnym fragmentem. Jeśli plan zawiera kolumnę
`Fragmenty/Readings`, wiele fragmentów można rozdzielić znakiem `|`.

Domyślnie zwykłe czytanie pokazuje całe fragmenty. Przy czytaniu można wybrać
**Widok czytania → Osobne rozdziały**: zakres `Rdz 1–3` daje wtedy trzy pola
odznaczania: `Rdz 1`, `Rdz 2`, `Rdz 3`. Wybór jest zapamiętywany osobno dla
profilu i planu na danym urządzeniu. Zmiana widoku zachowuje postęp.
Nadrabianie automatycznie pokazuje osobne rozdziały; po wyłączeniu wraca
wybrany widok zwykłego czytania. Obsługiwane są też `-`, `—`, `−`, księgi
numerowane (`1 Kor 1–3`) i zapisy mieszane, np. `Rdz 1–3; J 3,16–18`.
Średnik wewnątrz komórki CSV wymaga ujęcia całej komórki w cudzysłowy,
jeśli jest również separatorem kolumn.

Przecinek w `J 3,16–18` oznacza wersety, a nie listę rozdziałów.
Zakresy i listy wersetów, również przechodzące między rozdziałami
(`Rdz 1,20–2,3`), pozostają jednym dokładnym fragmentem do odznaczenia.
Dwukropek (`J 3:16–18`) jest również obsługiwany. Rozdziały i fragmenty
można łączyć średnikiem, np. `Rdz 1–3; 5; J 3,16–18; 4,1–5`.
Niejasne lub niepoprawne zapisy pozostają w całości. Starsze plany zachowują
dotychczasowy podział i zapisany postęp.

Jeżeli każdy wiersz ma datę w formacie `YYYY-MM-DD` lub `DD.MM.YYYY`, aplikacja
użyje dat z pliku. W przeciwnym razie wyliczy daty od wybranego startu i według
wybranej częstotliwości.

## Podmiana planu

Administrator może wybrać **Ustawienia → Plan grupy → Podmień plan**, wgrać nowy CSV
lub wybrać plan podstawowy, a następnie sprawdzić podgląd dla wszystkich osób.
Podmiana obejmuje całą grupę; członkowie, role i dostęp pozostają zachowane.

Postęp dopasowujemy po zapisie fragmentu, niezależnie od jego daty, pozycji
czy nagłówka kolumny. Ignorujemy wielkość liter, odstępy i rodzaj myślnika.
Powtarzające się fragmenty dopasowujemy kolejno, jeden do jednego.
Różnych skrótów ksiąg oraz dzielonych lub łączonych fragmentów nie dopasowujemy.
Podgląd pokazuje liczbę zachowanych i nieprzeniesionych zaznaczeń dla każdej osoby.
Dni i lokalne ustawienia nadrabiania są wyznaczane od nowa dla nowego planu.

W zapisie postępu indeks fragmentów jest dopisywany, a nie przestawiany.
Dzięki temu wcześniejsze i trwające zapisy nie oznaczą innego czytania po zmianie
kolejności. Kolejne podmiany są wersjonowane; stary podgląd nie nadpisze nowszego planu.

Po podmianie administrator może wybrać **Przywróć poprzedni plan** przez 7 dni.
Kopia zawiera harmonogram i postęp wszystkich osób sprzed podmiany, także
zaznaczenia bez dopasowania. Data wygaśnięcia jest widoczna w ustawieniach;
serwer odrzuca przywrócenie od chwili jej upływu. Potwierdzone przywrócenie
zastępuje bieżący plan i późniejsze zaznaczenia. Zachowuje aktualne osoby,
role i dostęp; nowo dołączone osoby zaczynają odzyskany plan bez zaznaczeń.
Kopia jest jednorazowa, a każda kolejna podmiana zapisuje tylko bezpośrednio
poprzedni stan na nowe 7 dni. Kopie powstają dla podmian wykonanych po wdrożeniu
tej funkcji. Pełna kopia jest prywatna i nie jest zwracana przez API grupy.
Przywracanie nadaje fragmentom nowe identyfikatory, więc stare i spóźnione
operacje nie zmienią odzyskanego postępu.

## Uruchomienie

```bash
npm install
npm run dev
```

Po wdrożeniu aplikację można zainstalować z menu przeglądarki. Service worker
jest rejestrowany tylko w buildzie produkcyjnym; w trybie deweloperskim pozostaje
wyłączony, żeby nie zakłócać HMR.

### Profil i odzyskiwanie dostępu

Imię jest nazwą wyświetlaną w grupie. Każde dołączenie przez zaproszenie
tworzy nowy profil (`memberId`) z własnym postępem, nawet przy takim samym
imieniu jak istniejąca osoba lub administrator. Nie przywraca wcześniejszego
profilu ani jego uprawnień. Istniejące profile, tokeny i postęp pozostają ważne.

Po utracie dostępu poproś administratora swojej grupy o pomoc. W **Ustawienia →
Osoby i uprawnienia** otwiera **Zarządzaj** przy Twoim profilu i wybiera **Utwórz link dostępu**.
Przekazuje Ci link lub QR ważny przez 10 minut. Link otwiera ekran potwierdzenia;
po wybraniu **Przywróć mój dostęp** wracasz do tego samego profilu, roli i postępu.
Możesz też wkleić link lub krótki kod na stronie startowej w **Odzyskaj dostęp
do mojego planu → Mam link lub kod od administratora**. Nie musisz wcześniej
zapisywać żadnego kodu ani podawać e-maila. Kod jest jednorazowy, a serwer
przechowuje tylko jego hash. Nie działa po usunięciu osoby lub odebraniu
uprawnień administratorowi, który go wystawił. Dostęp innych urządzeń zostaje.

Administrator może nadać tę rolę zaufanej osobie w **Ustawienia → Osoby i uprawnienia →
Zarządzaj → Nadaj rolę administratora**. Zmiana wymaga potwierdzenia i nie zmienia profilu ani
postępu. Drugi administrator może przywrócić dostęp również twórcy grupy.
Nie można odebrać roli ostatniemu administratorowi; administratora można usunąć
dopiero po odebraniu mu roli. Administratorzy mogą zapraszać osoby, zarządzać
rolami i przywracać profile — nadawaj tę rolę osobom, którym ufasz. Samotny
administrator powinien wyznaczyć drugą osobę lub połączyć inne urządzenie.

Zmiany członków, ról i tokenów są zapisywane jako kolejne, niezmienne wersje
metadanych grupy w Netlify Blobs. Równoczesne żądania zajmują osobne wersje
i ponownie sprawdzają uprawnienia, zamiast nadpisywać całą grupę. Istniejący
zapis jest punktem wyjścia, więc profile i postęp nie wymagają migracji.
Jednorazowe kody mają osobny, niezmienny znacznik użycia.

Osobiste kody awaryjne są na razie ukryte w interfejsie. Ustawienia i ekran
odzyskiwania prowadzą do pomocy administratora grupy lub połączenia urządzeń.
Istniejące dane kodów oraz API pozostają dostępne dla zgodności ze starszymi
wersjami aplikacji; ukrycie opcji nie unieważnia kodów ani tokenów urządzeń.
Serwer nadal przechowuje wyłącznie SHA-256 kodu w osobnym, prywatnym store
`plan-czytania-biblii-recovery`. Usuniętej osoby nie można odzyskać kodem.

Sesja może też wrócić z bezpiecznego cookie po utracie samego lokalnego zapisu.
Wylogowanie usuwa lokalny dostęp i cookie na tym urządzeniu. Samo imię lub
zaproszenie nie przywraca profilu; w aplikacji potrzebny jest link od administratora
albo dostęp na innym urządzeniu. Bez żadnej z tych
możliwości odzyskanie profilu nie jest możliwe.

### Łączenie urządzeń

Gdy masz dostęp na pierwszym urządzeniu:

1. Otwórz działający plan na pierwszym urządzeniu.
2. Przejdź do **Ustawienia → Dostęp i urządzenia → Otwórz ten plan na innym urządzeniu**.
3. Utwórz jednorazowy kod ważny przez 10 minut.
4. Na drugim urządzeniu wybierz **Mam już plan na innym urządzeniu → połącz
   urządzenie** i zeskanuj kod QR lub wpisz kod połączenia.

Oba urządzenia mają dostęp do tego samego profilu. Kod połączenia jest
jednorazowy i krótkotrwały. Łączenie urządzeń oraz link od administratora
nie wymagają wcześniejszego zapisywania osobistego kodu.

Sam Vite używa lokalnego zapisu w przeglądarce. Aby testować dokładnie ten sam
backend co na Netlify:

```bash
npx netlify dev
```

## Testy i build

```bash
npm test
npm run build
```

## Deploy na Netlify

1. Umieść projekt w repozytorium Git.
2. W Netlify wybierz **Add new project → Import an existing project**.
3. Netlify wykryje `netlify.toml`:
   - build: `npm run build`
   - katalog publikacji: `dist`
   - funkcje: `netlify/functions`
4. Uruchom deploy. Podstawowy plan nie wymaga zmiennych środowiskowych ani
   ręcznego tworzenia bazy. Dla powiadomień ustaw klucze VAPID opisane powyżej.

Netlify automatycznie udostępnia funkcjom poświadczenia do Blobs. Dane planu są
przechowywane między wdrożeniami w store `plan-czytania-biblii-groups`.

### Workflow produkcja/testy

- `main` jest branchem produkcyjnym i publikuje się pod adresem głównym.
- `develop` służy do testów i publikuje się jako branch deploy przed
  promowaniem zmian na `main`.
- Przed scaleniem zmian uruchom lokalnie `npm test` oraz `npm run build`, a
  następnie sprawdź wdrożenie `develop`.

### Profile testowe na DEV

[Otwórz panel testowy](https://develop--plan-czytania.netlify.app/?demo=1) i wybierz profil.
Pierwsze kliknięcie tworzy na DEV odrębną grupę 18 fikcyjnych osób. Sześć przycisków
pozwala zmienić osobę, zachowując zakładkę i ustawienia porównań UX.
Przeglądarka przechowuje dostęp do całej grupy, łącznie z administratorem.
Po wyczyszczeniu danych witryny albo na innym urządzeniu otrzymasz osobną kopię.

**Nowa kopia** rozpoczyna kolejny scenariusz od 12. dnia planu. Poprzednia grupa
pozostaje na serwerze, a panel zapamiętuje dostęp do najnowszej. Do testów używaj
fikcyjnych danych. **Wróć do aplikacji** otwiera zwykłą sesję.

## Synchronizacja planów między urządzeniami

W **Ustawienia → Dostęp i urządzenia → Synchronizuj wszystkie moje plany** pokaż kod na urządzeniu
z zapisanymi planami. Na drugim urządzeniu otwórz ten sam ekran i wybierz **Mam
kod z innego urządzenia**. Kod i QR są ważne przez 10 minut i służą do jednego
połączenia. Na urządzeniu bez planu synchronizacja jest również dostępna na
ekranie startowym.

Po potwierdzeniu urządzenia współdzielą listę planów. Lista odświeża się po
powrocie do aplikacji, przy otwarciu menu i podczas korzystania z aplikacji.
Jeśli oba urządzenia mają różne profile w tym samym planie, wybierz ten, którego
chcesz używać. Każdy profil zachowuje swój postęp. Wylogowanie z planu usuwa go z
listy na bieżącym urządzeniu. Odłączenie synchronizacji pozostawia zapisane
tam plany.

Serwer sprawdza dostęp do każdego dodawanego planu. Lista i jej poświadczenia
są szyfrowane w magazynie Blobs. Poświadczenie całego profilu trafia do
bezpiecznego cookie niedostępnego dla JavaScriptu.

## Model dostępu

To pragmatyczny model dla zaufanej, prywatnej grupy:

- identyfikator grupy jest losowym UUID;
- każda osoba ma oddzielny, długi token zapisany wyłącznie jako hash po stronie
  serwera;
- token urządzenia jest przypisany do `memberId`, a nie imienia; jest zapisany
  w przeglądarce i bezpiecznym cookie sesji;
- token zaproszenia znajduje się w części `#join=` linku, więc przeglądarka
  nie wysyła go jako część adresu w żądaniu HTTP;
- link zaproszenia daje możliwość utworzenia własnego profilu;
- token urządzenia lub kod odzyskiwania daje dostęp wyłącznie do przypisanego
  profilu, wraz z jego rolą; kod odzyskiwania ma 160 bitów losowości;
- administrator może tworzyć kolejne zaproszenia, nadawać role i wystawiać
  jednorazowy dostęp do konkretnego istniejącego profilu.

Nazwy osób i zbiorczy postęp są widoczne dla każdego, kto zna niezgadywalny
identyfikator grupy. Dla publicznej aplikacji o większej skali kolejnym krokiem
powinno być logowanie e-mail/OAuth i relacyjna baza danych.

## Plan podstawowy

Przycisk „Użyj planu podstawowego · 365 dni” wybiera plan Roberta Murraya
M’Cheyne’a (Daily Bread, 1842): 4 fragmenty dziennie, Stary Testament raz,
Nowy Testament i Psalmy dwa razy. Wybór ustawia codzienną częstotliwość.
365 dni czytania jest liczonych od wybranej daty startu. Istniejące grupy
nie są migrowane ani nadpisywane.

Źródło harmonogramu: https://github.com/khornberg/readingplans/blob/master/mcheyne.json
Opis planu: https://www.mcheyne.app/
Nazwy ksiąg dostosowano do polskich skrótów. Plik do pobrania: `/plan-podstawowy.csv`.
Stary adres `/plan-przykladowy.csv` pozostaje zgodny i udostępnia ten sam roczny plan.


### Narzędzia czytania na DEV

W panelu **DEV → Porównaj zmiany** można niezależnie włączyć szybkie uzupełnianie
postępu, linki do Biblii, historię czytania, refleksje, liczniki zdarzeń i ograniczenie
podpowiedzi. Na ekranie **Czytaj** kliknięcie fragmentu otwiera Biblię w nowej karcie. Domyślny przekład
to UBG. Zmienisz go w **Ustawienia → Aplikacja → Przekład Biblii**. Przycisk
obok fragmentu zaznacza pojedynczy fragment, a pole przy dacie zaznacza całą porcję. W zakładce
**Plan** są uzupełnianie postępu z podglądem i cofaniem, historia oraz refleksje.
Liczniki są dostępne w panelu DEV.
Historia używa dat zapisu zaznaczeń. Refleksje i wybór przekładu są lokalne.
Liczniki w DEV dotyczą bieżącej karty i nie wysyłają zdarzeń do PostHog.
