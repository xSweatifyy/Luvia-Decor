# Luvia Decor × TRELL – integrační API

Tento endpoint je bezpečná integrační vrstva mezi e-shopem a TRELLem.

## Zabezpečení a výchozí režim
- Každý požadavek vyžaduje `Authorization: Bearer <TRELL_SYNC_TOKEN>`.
- Výchozí režim je pouze náhled (`mode: "preview"`).
- Zápis do skladových zásob je vypnutý, dokud není ve Vercelu nastaveno `TRELL_SYNC_WRITE_ENABLED=true`.
- Doklad se zpracovává idempotentně podle typu dokladu, ID dokladu a řádku.
- Párování je pouze přes přesné SKU. Pro numerické kódy je povolen kandidát s prefixem X, protože exportní soubory TRELLu mohou prefix vynechat. Názvy produktů se nikdy nepoužívají k párování.
- Při neznámém/duplicitním SKU nebo nedostatečném stavu se celý doklad odmítne.

## Vercel Environment Variables
Nastavit v projektu `luvia-decor`:
- `TRELL_SYNC_TOKEN`: náhodný tajný token (min. 32 znaků).
- `TRELL_SYNC_WRITE_ENABLED`: ponechat `false` během testování; `true` až po kontrole SKU a ověření zálohy.

## Endpoint
`POST /api/orders?action=trell-sync`

### 1) Náhled příjemky / výdejky
```json
{
  "action": "inventory",
  "mode": "preview",
  "document": { "type": "receipt", "id": "PR-2027-001", "date": "2027-01-02" },
  "lines": [{ "lineId": "1", "sku": "000080", "quantity": 12 }]
}
```
Typ dokladu: `receipt` = příjem (+), `issue` = výdej (-).
Po kontrole lze poslat stejný doklad s `mode: "apply"`, ale jen po povolení zápisů ve Vercelu.

### 2) Export objednávek z e-shopu
```json
{ "action": "orders" }
```
Vrátí objednávky a řádky s SKU připravené pro převod do TRELL importu. Objednávky s chybějícím SKU budou v poli `blocked`.
**Pozor:** jde o neutrální JSON feed, nikoliv o potvrzený nativní importní formát TRELLu. Nativní import musí být ověřen na vzorovém importním souboru z TRELLu.

## Nutné dokončení před ostrým provozem
1. Doplnit SKU do produktů e-shopu. V aktuálním produkčním vzorku produktů nebylo SKU vyplněno, proto bude párování bezpečně vracet `unmatched` a export objednávek `blocked`.
2. Ověřit v TRELLu importní formát skladových výdejek/příjemek a možnost automatického exportu dokladů. Samotné sledování složky TRELL export nespouští.
3. Otestovat na kopii skladu / testovacím dokladu.
4. Teprve poté zapnout `TRELL_SYNC_WRITE_ENABLED=true`.

Historické doklady použité při vývoji nejsou automaticky přehrávány do aktuálního skladu.
