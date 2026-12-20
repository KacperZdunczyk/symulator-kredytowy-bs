import { useState } from "react";
import { api, money, outcomeLabels, type Result, type Row } from "./api";
import { percent, pl } from "./Fields";

export function Schedule({ r }: { r: Result }) {
  const [rows, load] = useState<Row[]>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  if (!r.payment_count) return null;
  return (
    <details
      className="schedule"
      onToggle={(e) => {
        if (e.currentTarget.open && !rows && !busy) {
          wait(true);
          fail("");
          api<Row[]>("simulations/" + r.id + "/schedule")
            .then(load)
            .catch((e) => fail(e.message))
            .finally(() => wait(false));
        }
      }}
    >
      <summary>Harmonogram spłaty · liczba rat {r.payment_count}</summary>
      <p>
        Kwoty w zł według oprocentowania nominalnego. Ostatnia rata uwzględnia
        korektę zaokrągleń.{" "}
        {r.snapshot.request.rate_type === "VARIABLE" &&
          "Prognoza zakłada stałą wartość stawki bazowej."}
      </p>
      {error ||
        (!rows ? (
          "Pobieranie…"
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {["Nr", "Termin", "Kapitał", "Odsetki", "Rata", "Saldo"].map(
                    (x) => (
                      <th key={x}>{x}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={String(x.number)}>
                    <td>{x.number}</td>
                    <td>{String(x.date).split("-").reverse().join(".")}</td>
                    {["principal", "interest", "payment", "balance"].map(
                      (k) => (
                        <td key={k}>{money(x[k], false)}</td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </details>
  );
}
export function Comparison({
  items,
  change,
}: {
  items: Result[];
  change: (rows: Result[]) => void;
}) {
  if (!items.length) return null;
  const metrics: [string, (r: Result) => string][] = [
    ["Produkt", (r) => String(r.snapshot.product.name)],
    ["Cel", (r) => pl(r.snapshot.request.mode)],
    ["Kwota kredytu", (r) => money(r.amount)],
    ["Okres", (r) => r.snapshot.request.term_months + " mies."],
    [
      "Raty",
      (r) =>
        pl(r.snapshot.request.repayment) +
        " · " +
        pl(r.snapshot.request.frequency).toLowerCase(),
    ],
    [
      "Oprocentowanie",
      (r) => pl(r.snapshot.request.rate_type) + " " + percent(r.nominal_pct),
    ],
    ["Liczba rat", (r) => String(r.payment_count)],
    [
      "Rata według oprocentowania nominalnego¹",
      (r) => money(r.nominal_payment),
    ],
    ["Rata do oceny zdolności¹", (r) => money(r.stressed_payment)],
    ["Odsetki łącznie", (r) => money(r.total_interest)],
    ["Suma kapitału i odsetek", (r) => money(r.total_paid)],
    [
      "Wskaźnik / limit",
      (r) =>
        r.ratio_type +
        " " +
        percent(r.ratio_pct) +
        " / " +
        percent(r.max_ratio_pct),
    ],
    ["Zapas do maksymalnej raty", (r) => money(r.reserve)],
    ["Ocena zdolności", (r) => outcomeLabels[r.status]],
  ];
  return (
    <section className="compare">
      <header>
        <h2>Porównanie wariantów · {items.length}/3</h2>
        <button className="light" onClick={() => change([])}>
          Wyczyść porównanie
        </button>
      </header>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Parametr</th>
              {items.map((r, i) => (
                <th key={r.id}>
                  Wariant {r.variant_number ?? i + 1}{" "}
                  <button
                    className="light"
                    onClick={() => change(items.filter((x) => x.id !== r.id))}
                  >
                    Usuń z porównania
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {metrics.map(([label, render]) => (
              <tr key={label}>
                <th>{label}</th>
                {items.map((r) => (
                  <td key={r.id}>{render(r)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>
        ¹ Dla rat malejących pokazano najwyższą ratę. Kwoty rat i rezerwy
        dotyczą wskazanego okresu spłaty. Zmiana klienta czyści porównanie.
      </small>
    </section>
  );
}
