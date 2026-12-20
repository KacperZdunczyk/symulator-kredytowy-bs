import { CooperativeClient } from "./Cooperative";
import { IdentityCheck, useIdentityCheck } from "./IdentityCheck";
import { useState, useEffect } from "react";
import { api, type Row, type Run, type Quote } from "./api";
export const names: Record<string, string> = {
  FARMER: "Rolnik indywidualny",
  MONTHLY: "Miesięcznie",
  QUARTERLY: "Kwartalnie",
  SEMIANNUAL: "Półrocznie",
  ANNUAL: "Rocznie",
  ASSESS: "Ocena zdolności",
  MAXIMUM: "Maksymalna kwota",
  TARGET: "Oczekiwana rata",
  ACTIVE: "Aktywna",
  PLANNED: "Zaplanowana",
  EXPIRED: "Zakończona",
  NBP: "Stopa referencyjna NBP",
  "1M": "WIBOR 1M",
  "3M": "WIBOR 3M",
  "6M": "WIBOR 6M",
  "12M": "WIBOR 12M",
  MORTGAGE: "Hipoteczny",
  JDG: "Jednoosobowa działalność gospodarcza (JDG)",
  WORKING_CAPITAL: "Obrotowy",
  CONSOLIDATION: "Konsolidacyjny",
  CASH: "Gotówkowy",
  AGRICULTURAL: "Rolniczy",
  INVESTMENT: "Inwestycyjny",
  FIXED: "Stałe",
  VARIABLE: "Zmienne",
  ANNUITY: "Równe",
  EQUAL_PRINCIPAL: "Malejące",
  PERSON: "Osoba fizyczna",
  COMPANY: "Firma",
};
export const pl = (x: Row[string]) =>
  names[String(x)] ?? String(x ?? "—").replace(".", ",");
export const percent = (x: Row[string] | undefined) =>
  x == null ? "—" : pl(x) + "%";
export function data(form: HTMLFormElement) {
  const row: Record<string, string> = {};
  new FormData(form).forEach((value, k) => {
    const v = String(value).trim();
    if (v)
      row[k] = /^(first_name|last_name|company_name|name)$/.test(k)
        ? v
        : v.replace(",", ".");
  });
  return row;
}
export function Field({
  k,
  title,
  r = {},
  optional = false,
  kind = "decimal",
}: {
  k: string;
  title: string;
  r?: Row;
  optional?: boolean;
  kind?: string;
}) {
  return (
    <label>
      {title}
      <input
        name={k}
        inputMode={k === "pesel" || k === "nip" ? "numeric" : undefined}
        defaultValue={String(r[k] ?? "")}
        required={!optional}
        type={kind === "date" ? "date" : "text"}
        pattern={
          kind === "decimal"
            ? "[0-9]+([.,][0-9]+)?"
            : kind === "int"
              ? "[0-9]+"
              : undefined
        }
      />
    </label>
  );
}
export function Budget({ r = {} }: { r?: Row }) {
  return (
    <>
      <div className="fields">
        {r.farmer ? (
          <Field
            key="annual"
            k="annual_income"
            title="Roczny dochód netto gospodarstwa rolnego (zł)"
            r={r}
            optional
          />
        ) : (
          <Field
            key="monthly"
            k="monthly_income"
            title="Miesięczny dochód netto (zł)"
            r={r}
            optional
          />
        )}
        <Field
          k="living_costs"
          title="Miesięczne koszty utrzymania (zł)"
          r={{ living_costs: r.living_costs ?? "0" }}
        />
        <Field
          k="monthly_obligations"
          title="Stałe zobowiązania miesięczne, w tym raty kredytów (zł)"
          r={r}
          optional
        />
        <Field
          k="credit_limits"
          title="Przyznane limity kart kredytowych i debetów (zł)"
          r={{ credit_limits: r.credit_limits ?? "0" }}
        />
      </div>
      <p>
        Limity podaj osobno, bez doliczania ich do zobowiązań. Koszty utrzymania
        nie obejmują rat i innych zobowiązań finansowych. Każdy wydatek
        uwzględnij tylko raz.
      </p>
    </>
  );
}
export function Choice({
  title,
  k,
  values,
  value,
  change,
}: {
  title: string;
  k: string;
  values: string[];
  value: string;
  change?: (x: string) => void;
}) {
  return (
    <label>
      {title}
      <select name={k} value={value} onChange={(e) => change?.(e.target.value)}>
        {values.map((v) => (
          <option key={v} value={v}>
            {v === "BOTH"
              ? k === "repayment"
                ? "Równe i malejące"
                : "Stałe i zmienne"
              : pl(v)}
          </option>
        ))}
      </select>
    </label>
  );
}
function RatePreview({ tenor }: { tenor: string }) {
  const [quote, setQuote] = useState<Quote>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<Quote>(tenor === "NBP" ? "nbp" : "wibor")
      .then((q) => {
        if (active) setQuote(q);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [tenor]);
  return (
    <div className="rate-preview" role="status">
      {error ||
        (quote ? (
          <>
            <strong>{percent(quote.values[tenor])}</strong> ·{" "}
            {tenor === "NBP" ? "obowiązuje od" : "notowanie z"} {quote.day} ·{" "}
            <a target="_blank" rel="noreferrer" href={quote.source}>
              Źródło
            </a>
          </>
        ) : (
          "Pobieranie stawki…"
        ))}
    </div>
  );
}
function MemberDiscount({
  row,
  variable = false,
}: {
  row: Row;
  variable?: boolean;
}) {
  const key = variable
    ? "member_margin_discount_pp"
    : "member_fixed_discount_pp";
  const [enabled, toggle] = useState(
    !!row[key] && !/^0([.]0+)?$/.test(String(row[key])),
  );
  return (
    <div className="discount">
      <label className="tick">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => toggle(e.target.checked)}
        />
        {variable
          ? "Obniż marżę członkom banku"
          : "Obniż oprocentowanie stałe członkom banku"}
      </label>
      {enabled && (
        <Field
          k={key}
          r={{
            [key]:
              row[key] && !/^0([.]0+)?$/.test(String(row[key])) ? row[key] : "",
          }}
          title={
            variable ? "Obniżka marży (p.p.)" : "Obniżka stałej stopy (p.p.)"
          }
        />
      )}
    </div>
  );
}
export function Editor({
  advisor = false,
  chooseExisting,
  client,
  row: r,
  run,
  done,
  close,
}: {
  advisor?: boolean;
  chooseExisting?: (row: Row) => void;
  client: boolean;
  row: Row;
  run: Run;
  done: (saved: Row) => void;
  close: () => void;
}) {
  const [type, setType] = useState(
    r.farmer
      ? "FARMER"
      : r.pesel && r.nip
        ? "JDG"
        : r.nip
          ? "COMPANY"
          : "PERSON",
  );
  const check = useIdentityCheck(client, type, r, advisor);
  function identifier(k: "pesel" | "nip") {
    const change = k === "pesel" ? check.setPesel : check.setNip;
    return (
      <label>
        {k.toUpperCase()}
        <input
          name={k}
          required
          inputMode="numeric"
          value={check[k]}
          onChange={(e) => change(e.target.value.replace(/[ -]/g, ""))}
        />
      </label>
    );
  }
  const [cat, setCat] = useState(String(r.product_category ?? "CASH"));
  const [rate, setRate] = useState(String(r.rate_type ?? "FIXED"));
  const [rep, setRep] = useState(String(r.repayment ?? "ANNUITY"));
  const [tenor, setTenor] = useState(String(r.tenor ?? "3M"));
  const [buffer, toggle] = useState(
    !!r.variable_rate_buffer_pp &&
      !/^0([.]0+)?$/.test(String(r.variable_rate_buffer_pp)),
  );
  const field = (k: string, title: string, kind = "decimal") => (
    <Field key={k} {...{ k, title, kind, r }} />
  );
  return (
    <section>
      <h2>
        {advisor && r.id
          ? "Edycja danych klienta"
          : r.id
            ? "Edycja"
            : client
              ? "Nowy klient"
              : "Nowy produkt"}
      </h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (check.blocked) return;
          const body = data(e.currentTarget);
          if (client) body.farmer = String(type === "FARMER");
          delete body.kind;
          const path = advisor
            ? "simulations/clients"
            : client
              ? "clients"
              : "products";
          run(async () =>
            done(
              await api<Row>(
                r.id ? path + "/" + r.id : path,
                r.id ? "PUT" : "POST",
                body,
              ),
            ),
          );
        }}
      >
        {client ? (
          <>
            <div className="fields">
              <Choice
                title="Typ klienta"
                k="kind"
                values={["PERSON", "COMPANY", "JDG", "FARMER"]}
                value={type}
                change={setType}
              />
              {type !== "COMPANY" && (
                <>
                  {field("first_name", "Imię", "text")}
                  {field("last_name", "Nazwisko", "text")}
                  {identifier("pesel")}
                </>
              )}
              {(type === "COMPANY" || type === "JDG") && (
                <>
                  <Field
                    k="company_name"
                    title={
                      type === "JDG"
                        ? "Nazwa firmy (opcjonalnie)"
                        : "Nazwa firmy"
                    }
                    kind="text"
                    r={r}
                    optional={type === "JDG"}
                  />
                  {identifier("nip")}
                </>
              )}
            </div>
            <IdentityCheck check={check} run={run} choose={chooseExisting} />
            <CooperativeClient row={r} />
            <Budget r={{ ...r, farmer: type === "FARMER" }} />
          </>
        ) : (
          <div className="fields">
            {field("name", "Nazwa produktu", "text")}
            <label className="tick">
              <input
                type="checkbox"
                value="true"
                name="members_only"
                defaultChecked={!!r.members_only}
              />{" "}
              Tylko dla członków banku
            </label>
            <fieldset className="offer-dates">
              <legend>Okres dostępności oferty</legend>
              <div className="fields">
                <Field
                  k="valid_from"
                  kind="date"
                  r={r}
                  title="Dostępna od"
                  optional
                />
                <Field
                  k="valid_until"
                  kind="date"
                  r={r}
                  title="Dostępna do (włącznie)"
                  optional
                />
              </div>
              <small>
                Puste pole oznacza brak ograniczenia z tej strony. Liczy się
                dzień wykonania symulacji.
              </small>
            </fieldset>
            <Choice
              title="Kategoria"
              k="product_category"
              value={cat}
              change={setCat}
              values={[
                "CASH",
                "MORTGAGE",
                "CONSOLIDATION",
                "INVESTMENT",
                "AGRICULTURAL",
                "WORKING_CAPITAL",
              ]}
            />
            {cat === "MORTGAGE" && (
              <Field
                k="min_down_payment_pct"
                title="Minimalny wkład własny (%)"
                r={{ min_down_payment_pct: r.min_down_payment_pct ?? "20" }}
              />
            )}
            {field("max_amount", "Maksymalna kwota (zł)")}
            {field("max_term_months", "Maksymalny okres (mies.)", "int")}
            {field(
              "max_ratio_pct",
              "Maksymalny poziom " +
                (cat === "MORTGAGE" ? "DSTI" : "DTI") +
                " (%)",
            )}
            <Choice
              title="Raty"
              k="repayment"
              values={["ANNUITY", "EQUAL_PRINCIPAL", "BOTH"]}
              value={rep}
              change={setRep}
            />
            <Choice
              title="Oprocentowanie"
              k="rate_type"
              values={["FIXED", "VARIABLE", "BOTH"]}
              value={rate}
              change={setRate}
            />
            <fieldset
              className="rate-group"
              hidden={rate === "VARIABLE"}
              disabled={rate === "VARIABLE"}
            >
              <legend>Oprocentowanie stałe</legend>
              {field("fixed_pct", "Oprocentowanie stałe w skali roku (%)")}
              <MemberDiscount row={r} />
            </fieldset>
            <fieldset
              className="rate-group"
              hidden={rate === "FIXED"}
              disabled={rate === "FIXED"}
            >
              <legend>Oprocentowanie zmienne</legend>
              <Choice
                title="Stawka bazowa"
                k="tenor"
                values={["1M", "3M", "6M", "12M", "NBP"]}
                value={tenor}
                change={setTenor}
              />
              {rate !== "FIXED" && <RatePreview key={tenor} tenor={tenor} />}
              {field("margin_pp", "Marża (p.p.)")}
              <MemberDiscount row={r} variable />
              <label>
                <input
                  type="checkbox"
                  checked={buffer}
                  onChange={() => toggle(!buffer)}
                />
                Bufor bezpieczeństwa dla oprocentowania zmiennego
              </label>
              {buffer &&
                field("variable_rate_buffer_pp", "Bufor bezpieczeństwa (p.p.)")}
            </fieldset>
          </div>
        )}
        {advisor && r.id && (
          <p>
            Zmiany zostaną zapisane w kartotece klienta i zastąpią kwoty wpisane
            tymczasowo we wniosku.
          </p>
        )}
        <button disabled={check.blocked}>
          {advisor
            ? r.id
              ? "Zapisz dane klienta"
              : "Zapisz i wybierz do wniosku"
            : "Zapisz"}
        </button>{" "}
        <button className="light" type="button" onClick={close}>
          Anuluj
        </button>
      </form>
    </section>
  );
}
