# Konta w Planie czytania Biblii

Utworzenie i dołączenie do planu nadal działa bez konta. Konto można dodać z ekranu startowego, zaproszenia lub Ustawień. Powracający czytelnik widzi propozycję po wcześniejszych podpowiedziach aplikacji. Wybór „Czytaj bez konta” wyłącza ją na tym urządzeniu.

Zalogowanie dodaje zweryfikowane profile z urządzenia do listy na koncie. Jeśli w jednym planie są dwa różne profile, aplikacja poprosi o wybór. Postęp zostaje przy każdym z nich. Urządzenie połączone wcześniej kodem przełącza się na synchronizację przez konto. Pozostałe urządzenia można zalogować tą samą metodą.

Wylogowanie z konta usuwa z tego urządzenia zapisane dostępy do planów. Wylogowanie z pojedynczego planu ukrywa go lokalnie do ponownego zalogowania na konto. Sesja konta wygasa po 30 dniach. Dotychczasowy dostęp lokalny do planów pozostaje dostępny po wygaśnięciu sesji.

## Konfiguracja na develop

Rejestracja e-mailem wymaga hasła od 12 do 256 znaków. Adres jest identyfikatorem. Aplikacja nie wysyła wiadomości weryfikacyjnych ani linków do zmiany hasła. Hasło zabezpiecza klucz listy planów przez scrypt. Zachowaj też kod odzyskiwania dostępu do planu.

Dla logowania zewnętrznego ustaw w Netlify w zakresie Functions dla gałęzi develop stały sekret `READING_ACCOUNT_KEY` (np. 32 losowe bajty zakodowane base64) i pary zmiennych z tabeli. Zachowaj klucz w bezpiecznym miejscu. Jego zmiana lub zmiana identyfikatora klienta odłączy istniejące listy planów. Sekretów nie dodawaj do repozytorium ani do zmiennych VITE.

| Dostawca | Zmienne Functions | Dozwolony adres powrotu HTTPS |
| --- | --- | --- |
| Google OAuth (aplikacja internetowa) | `READING_GOOGLE_CLIENT_ID`, `READING_GOOGLE_CLIENT_SECRET` | `https://develop--plan-czytania.netlify.app/account/google` |
| Facebook Login (web) | `READING_FACEBOOK_CLIENT_ID`, `READING_FACEBOOK_CLIENT_SECRET` | `https://develop--plan-czytania.netlify.app/account/facebook` |
| Sign in with Apple (Services ID) | `READING_APPLE_CLIENT_ID`, `READING_APPLE_CLIENT_SECRET` | `https://develop--plan-czytania.netlify.app/account/apple` |

W panelu każdego dostawcy zarejestruj odpowiedni adres powrotu. Dla Apple dodaj domenę i jako sekret klienta podaj podpisany JWT. Odnawiaj go przed upływem ważności (maksymalnie 6 miesięcy). Po ustawieniu zmiennych ponownie wdroż develop. Metody bez konfiguracji są wyłączone. Pierwsze udane logowanie u dostawcy tworzy konto. Kolejne przywraca listę planów. Różne metody nie łączą się automatycznie po adresie e-mail.

Do lokalnej obsługi kont potrzebne są funkcje Netlify i Blobs (`npm run netlify:dev`). Sam Vite udostępnia lokalny tryb gościa.
