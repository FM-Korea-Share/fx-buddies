# fx-buddies

Currency mascot images for the 환율 비교 (currency compare) widget.

| File | Currency | Mascot |
|---|---|---|
| krw.png | Korea (₩) | white tiger |
| jpy.png | Japan (¥) | shiba dog |
| cny.png | China (¥) | panda |
| twd.png | Taiwan (NT$) | moon bear |
| thb.png | Thailand (฿) | elephant |
| myr.png | Malaysia (RM) | tiger |
| sgd.png | Singapore (S$) | lion mermaid |
| vnd.png | Vietnam (₫) | water buffalo |
| php.png | Philippines (₱) | sun bird |

256×256 PNG, transparent background. Served via `https://cdn.jsdelivr.net/gh/FM-Korea-Share/fx-buddies@main/<code>.png`.

## Scriptable widget

`fx-buddies.js` is a [Scriptable](https://apps.apple.com/app/id1405459188) widget for any iPhone. Install guide (Korean): https://fm-korea-share.github.io/fx-buddies/

- Tap the widget to open a menu: source currency, target currency, type an amount, swap.
- Rates: [fawazahmed0/currency-api](https://github.com/fawazahmed0/exchange-api) via jsDelivr, KRW base, one point every 2 days for a month plus today. Rates and mascots are cached on the phone for offline use.

## Tests

```
npm test
```

Runs the script under Node with a small stand-in for the Scriptable API (`test/mock.mjs`).
