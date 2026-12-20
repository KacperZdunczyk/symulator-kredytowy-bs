import { useEffect, useState } from "react";
import { api, type Row } from "./api";
import { pl, percent } from "./Fields";

type Rate =
  | { error: string }
  | {
      base_pct: string;
      nominal_pct: string;
      effective_margin_pp: string;
      member_discount_pp: string;
      stressed_pct: string;
      buffer_pp: string;
      source: string;
      day: string;
    };
type Rates = Record<string, Rate>;

export function useProductRates(path: string) {
  const [state, set] = useState<{
    path: string;
    rates: Rates;
    error?: string;
  }>();
  useEffect(() => {
    if (!path) {
      set(undefined);
      return;
    }
    let active = true;
    const load = () =>
      api<Rates>(path)
        .then((rates) => {
          if (active) set({ path, rates });
        })
        .catch(() => {
          if (active)
            set({
              path,
              rates: {},
              error: "Nie udało się pobrać oprocentowania.",
            });
        });
    load();
    const timer = setInterval(load, 900000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [path]);
  return (id: Row[string]): Rate | undefined =>
    state?.path !== path
      ? undefined
      : state.error
        ? { error: state.error }
        : (state.rates[String(id)] ?? { error: "Brak notowania." });
}

export function VariableRate({
  product,
  rate,
  details = false,
}: {
  product: Row;
  rate?: Rate;
  details?: boolean;
}) {
  if (!rate || "error" in rate)
    return (
      <div>
        Zmienne · {pl(product.tenor)} + {pl(product.margin_pp)} p.p.
        <br />
        <small>{rate?.error ?? "Pobieranie stawki…"}</small>
      </div>
    );
  const buffered = !/^0([.]0+)?$/.test(rate.buffer_pp);
  return (
    <div className={details ? "variable-breakdown" : "variable-summary"}>
      <strong>
        {details ? "Oprocentowanie zmienne" : "Zmienne"}{" "}
        {percent(rate.nominal_pct)}
      </strong>
      <div>
        <a href={rate.source} target="_blank" rel="noreferrer">
          {pl(product.tenor)}
        </a>{" "}
        {percent(rate.base_pct)} + marża {pl(rate.effective_margin_pp)} p.p.
        {details && !/^0([.]0+)?$/.test(rate.member_discount_pp) && (
          <div>
            Obniżka członkowska {pl(rate.member_discount_pp)} p.p. od marży{" "}
            {pl(product.margin_pp)} p.p.
          </div>
        )}
      </div>
      {details && (
        <>
          <small>
            {product.tenor === "NBP" ? "Stawka obowiązuje od" : "Notowanie z"}{" "}
            {rate.day}
          </small>
          <div className="buffer-total">
            <strong>
              {buffered
                ? "Oprocentowanie po uwzględnieniu bufora"
                : "Oprocentowanie do oceny zdolności"}{" "}
              {percent(rate.stressed_pct)}
            </strong>
            <div>
              {buffered
                ? "Bufor bezpieczeństwa +" + pl(rate.buffer_pp) + " p.p."
                : "Bez bufora bezpieczeństwa"}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
