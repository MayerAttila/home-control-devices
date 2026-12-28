# Home Control Devices

LG webOS vezérlés a [Home Control](https://github.com/MayerAttila/home-control) rendszerhez. A szolgáltatás végzi az LG-felderítést, a párosítást, a Wake-on-LAN ébresztést, a távirányítást, az alkalmazások indítását és a natív Jellyfin újracsatlakoztatását.

## Fejlesztés

Node.js 22.12 vagy újabb szükséges. A függőségeket az `npm ci`, a teszteket az `npm test` parancs kezeli. A teszt TV helyett szimulált válaszokat használ.

Helyi módban az Electron külön folyamatban indítja a server.cjs modult. A kommunikáció IPC-n keresztül zajlik. A párosítási állományok az Electron felhasználói könyvtárában maradnak.

## Önálló szolgáltatás

Az `npm start` a 127.0.0.1 címen a 8791-es porton indítja a belső HTTP-szolgáltatást. A HC_DEVICES_TOKEN és a HC_MEDIA_TOKEN két külön, legalább 32 karakteres titok. A belső POST /devices/tv végpont a Devices Bearer kulcsot és az X-HC-Client fejlécet várja. A kliens az API POST /api/v1/devices/tv végpontját használja a saját API-kulcsával.

A Media szolgáltatás a Jellyfin szervercíméhez és a webOS munkamenet ellenőrzéséhez kell. A többi parancs közvetlenül az LG tévéhez megy. A webOS kulcsok, tanúsítványok és ébresztési adatok a privát state könyvtárba kerülnek. A TV-hez való hozzáférés közös a hitelesített otthoni kliensek között.

[Jetson telepítési útmutató](https://github.com/MayerAttila/home-control/tree/main/infrastructure/jetson-devices)
