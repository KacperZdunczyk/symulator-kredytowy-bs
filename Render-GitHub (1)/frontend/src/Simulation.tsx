import { Schedule, Comparison } from "./Analysis";
import {
  Search,
  ChevronDown,
  CircleCheck,
  CircleX,
  CircleAlert,
} from "lucide-react";
import { VariableRate, useProductRates } from "./ProductRates";
import { ClientSearch } from "./ClientSearch";
import { useEffect, useState, useRef } from "react";
import type { Alternative } from "./api";
import {
  api,
  money,
  outcomeLabels,
  type Row,
  type Result,
  type Run,
} from "./api";
import { Editor, Field, Budget, pl, percent, data } from "./Fields";
import { useRows } from "./Catalog";

function today() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw" }).format(
    new Date(),
  );
}
function oldPct(x: string) {
  const [a, b = ""] = x.split(".");
  return (
    (a + b.padEnd(2, "0").slice(0, 2)).replace(/^0+(?=\d)/, "") +
    "," +
    b.padEnd(4, "0").slice(2, 4) +
    "%"
  );
}
export function Decision({
  r,
  apply,
}: {
  r: Result;
  apply?: (change: Alternative) => void;
}) {
  const s = r.snapshot,
    q = s.request;
  return (
    <>
      <div className={"decision " + r.status} role="status">
        <h2>Ocena {outcomeLabels[r.status].toLowerCase()}</h2>
        {r.status !== "ELIGIBLE" && (
          <strong>
            {r.status === "NOT_ELIGIBLE"
              ? "Przyczyny negatywnej oceny"
              : "Dane do uzupełnienia"}
          </strong>
        )}
        <ul>
          {r.reasons.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </div>
      {r.age_notice && <div className="warn">{r.age_notice}</div>}
      <p>
        {s.client_name} · {s.product.name} ·{" "}
        {(r.amount ?? q.requested_amount) != null &&
          money(r.amount ?? q.requested_amount) + " · "}
        {q.term_months} mies.
      </p>
      {q.mode && (
        <p>
          {pl(q.mode)}
          {q.target_payment ? " do " + money(q.target_payment) : ""} ·{" "}
          {pl(q.frequency)}
        </p>
      )}
      {r.purchase_price && (
        <p>
          Cena zakupu {money(r.purchase_price)} · LtV {percent(r.ltv_pct)}
        </p>
      )}
      {r.end_date && (
        <p>
          Okres kredytowania od{" "}
          {String(q.start_date).split("-").reverse().join(".")} do{" "}
          {r.end_date.split("-").reverse().join(".")}
        </p>
      )}
      {r.retirement_notice && <div className="warn">{r.retirement_notice}</div>}
      {r.required_down_payment && (
        <p>
          Wkład własny {money(q.down_payment)} ({percent(r.down_payment_pct)}) ·
          minimum {percent(s.product.min_down_payment_pct)} (
          {money(r.required_down_payment)})
        </p>
      )}
      {q.repayment && (
        <p>
          Raty {pl(q.repayment).toLowerCase()} · oprocentowanie{" "}
          {pl(q.rate_type).toLowerCase()} {percent(r.nominal_pct)}
        </p>
      )}
      {s.quote && (
        <p>
          {pl(s.product.tenor)} {s.product.tenor === "NBP" ? "od" : "z"}{" "}
          {s.quote.day} · {percent(s.quote.values[String(s.product.tenor)])}
        </p>
      )}
      {q.rate_type === "VARIABLE" && r.stressed_pct && (
        <p>
          {/^0([.]0+)?$/.test(r.buffer_pp ?? "0")
            ? "Do oceny zdolności bez bufora"
            : "Oprocentowanie po uwzględnieniu bufora"}{" "}
          <strong>{percent(r.stressed_pct)}</strong>
        </p>
      )}
      {r.area_notice && (
        <div className={r.area_status === "IN" ? "" : "warn"}>
          {r.area_notice}
        </div>
      )}
      {r.member_discount_pp && !/^0([.]0+)?$/.test(r.member_discount_pp) && (
        <p>
          Preferencja członkowska ·{" "}
          {q.rate_type === "VARIABLE" ? "marża" : "stopa stała"} niższa o{" "}
          {pl(r.member_discount_pp)} p.p.
          {r.effective_margin_pp &&
            " · marża po obniżce " + pl(r.effective_margin_pp) + " p.p."}
        </p>
      )}
      {r.period_income != null && (
        <>
          <h3>Budżet wnioskodawcy</h3>
          {r.period_months && r.period_months > 1 && (
            <p>
              Kwoty w budżecie dotyczą jednego okresu spłaty ({r.period_months}{" "}
              mies.).
            </p>
          )}
          <header>
            Dochód netto
            {r.period_months && r.period_months > 1
              ? " za " + r.period_months + " mies."
              : ""}
            <b>{money(r.period_income)}</b>
          </header>
          {r.living_costs && (
            <header>
              Koszty utrzymania<b>{money(r.living_costs)}</b>
            </header>
          )}
          <header>
            {r.period_months === 1
              ? "Zobowiązania miesięczne"
              : "Zobowiązania za okres spłaty"}
            <b>
              {money(
                r.expenses ??
                  s.client.monthly_obligations ??
                  s.client.monthly_expenses,
              )}
            </b>
          </header>
          {r.limit_charge && (
            <header>
              W tym obciążenie z tytułu limitów<b>{money(r.limit_charge)}</b>
            </header>
          )}
          {r.required_surplus && (
            <header>
              Wymagana nadwyżka po spłacie<b>{money(r.required_surplus)}</b>
            </header>
          )}
          {r.available && (
            <header>
              Środki do obsługi kredytu<b>{money(r.available)}</b>
            </header>
          )}
          {r.max_payment && (
            <header>
              Maksymalna dopuszczalna rata<b>{money(r.max_payment)}</b>
            </header>
          )}
        </>
      )}
      {r.nominal_payment && (
        <>
          <h3>Ocena zdolności kredytowej</h3>
          <header>
            {q.repayment === "EQUAL_PRINCIPAL"
              ? "Najwyższa rata kredytu"
              : "Rata kredytu"}
            <b>{money(r.nominal_payment)}</b>
          </header>
          {r.buffer_pp && !/^0([.]0+)?$/.test(r.buffer_pp) && (
            <header>
              Rata z buforem {pl(r.buffer_pp)} p.p.
              <b>{money(r.stressed_payment)}</b>
            </header>
          )}
          {r.reserve && (
            <header>
              {r.reserve.startsWith("-")
                ? "Przekroczenie maksymalnej raty"
                : "Zapas do maksymalnej raty"}
              <b>{money(r.reserve.replace(/^-/, ""))}</b>
            </header>
          )}
          <header>
            {r.ratio_type} wnioskodawcy / limit
            <b>
              {r.ratio_pct ? percent(r.ratio_pct) : oldPct(r.ratio)} /{" "}
              {r.max_ratio_pct ? percent(r.max_ratio_pct) : oldPct(r.max_ratio)}
            </b>
          </header>
          <header>
            {r.disposable_income?.startsWith("-")
              ? "Niedobór środków po spłacie raty"
              : "Nadwyżka po spłacie raty"}
            <b>{money(r.disposable_income?.replace(/^-/, ""))}</b>
          </header>
          {s.client.monthly_obligations != null && (
            <p className="ratio-note">
              Wskaźnik uproszczony obejmuje zobowiązania finansowe
              {r.limit_charge != null
                ? " wraz z obciążeniem z tytułu limitów"
                : ""}{" "}
              i ratę do oceny zdolności.
            </p>
          )}
          {r.status === "ELIGIBLE" && (!q.mode || q.mode === "ASSESS") && (
            <header>
              Maksymalna kwota<b>{money(r.max_available)}</b>
            </header>
          )}
        </>
      )}
      {r.payment_count && (
        <>
          <header>
            Odsetki łącznie<b>{money(r.total_interest)}</b>
          </header>
          <header>
            Suma kapitału i odsetek<b>{money(r.total_paid)}</b>
          </header>
          <Schedule key={r.id} r={r} />
        </>
      )}
      {apply && !!r.suggestions?.length && (
        <>
          <h3>Możliwe zmiany</h3>
          {r.alternatives?.length ? (
            <>
              <p>
                Wybierz wariant, aby przeliczyć zdolność i zapisać nowy wynik w
                historii.
              </p>
              {r.alternatives.map((change) => (
                <button
                  key={change.label}
                  type="button"
                  className="proposal"
                  onClick={() => apply(change)}
                >
                  {change.label} <span aria-hidden="true">→</span>
                </button>
              ))}
            </>
          ) : (
            r.suggestions.map((x) => <p key={x}>{x}</p>)
          )}
        </>
      )}
    </>
  );
}
function VariantList({ root }: { root: Result }) {
  const [page, go] = useState(1);
  const [rows, set] = useState<Result[]>();
  const [error, fail] = useState("");
  const [selected, select] = useState<Result[]>([]);
  useEffect(() => {
    let active = true;
    set(undefined);
    fail("");
    api<{ items: Result[] }>(
      "simulations/" + root.case_id + "/variants?page=" + page,
    )
      .then((d) => {
        if (active) set(d.items);
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, [page, root.case_id]);
  return (
    <>
      <p>
        Rozwiń wariant, aby zobaczyć jego wynik i harmonogram. Możesz porównać
        do trzech wariantów.
      </p>
      {error ||
        (!rows
          ? "Ładowanie wariantów…"
          : rows.map((r) => {
              const q = r.snapshot.request;
              const picked = selected.some((x) => x.id === r.id);
              return (
                <div key={r.id} className="variant-row">
                  <details>
                    <summary>
                      <strong>Wariant {r.variant_number}</strong> ·{" "}
                      {r.snapshot.product.name} ·{" "}
                      {money(r.amount ?? q.requested_amount)} · {q.term_months}{" "}
                      mies. · {pl(q.repayment)} · {pl(q.rate_type)} · Ocena{" "}
                      {outcomeLabels[r.status].toLowerCase()}
                    </summary>
                    <small>{new Date(r.created_at).toLocaleString("pl")}</small>
                    <Decision r={r} />
                  </details>
                  {r.nominal_payment && (
                    <label>
                      <input
                        type="checkbox"
                        checked={picked}
                        disabled={!picked && selected.length >= 3}
                        onChange={() =>
                          select(
                            picked
                              ? selected.filter((x) => x.id !== r.id)
                              : [...selected, r],
                          )
                        }
                      />{" "}
                      Porównaj wariant {r.variant_number}
                    </label>
                  )}
                </div>
              );
            }))}
      {(root.variant_count ?? 0) > 25 && (
        <div className="bar">
          <button disabled={page === 1} onClick={() => go(page - 1)}>
            Poprzednie warianty
          </button>
          {page}
          <button
            disabled={page * 25 >= (root.variant_count ?? 0)}
            onClick={() => go(page + 1)}
          >
            Następne warianty
          </button>
        </div>
      )}
      <Comparison items={selected} change={select} />
    </>
  );
}
const outcomes = {
  ELIGIBLE: CircleCheck,
  NOT_ELIGIBLE: CircleX,
  CONDITIONAL: CircleAlert,
};
function HistoryEntry({ r }: { r: Result }) {
  const [open, expand] = useState(false);
  const size = r.variant_count ?? 1;
  return (
    <details
      className="history-entry"
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary>
        <strong>{r.snapshot.client_name}</strong>
        <time dateTime={r.created_at}>
          {new Date(r.created_at).toLocaleString("pl")}
        </time>
        <ChevronDown aria-hidden="true" size={20} />
        <span className="case-meta">
          Wniosek nr {r.case_id} ·{" "}
          {size === 1
            ? r.snapshot.product.name +
              " · " +
              money(r.amount ?? r.snapshot.request.requested_amount)
            : "Ostatni wariant · " + r.snapshot.product.name}
        </span>
        <span className="case-results">
          <b>
            {size}{" "}
            {size === 1
              ? "wariant"
              : size % 10 >= 2 &&
                  size % 10 <= 4 &&
                  !(size % 100 >= 12 && size % 100 <= 14)
                ? "warianty"
                : "wariantów"}
          </b>
          {(r.variant_statuses ?? [r.status]).map((status, i) => {
            const Icon = outcomes[status];
            return (
              <span key={i} className={"outcome " + status}>
                <Icon size={15} aria-hidden="true" />
                {size > 1 && i + 1 + ". "}
                Ocena {outcomeLabels[status].toLowerCase()}
              </span>
            );
          })}
        </span>
      </summary>
      {size === 1 ? <Decision r={r} /> : open && <VariantList root={r} />}
    </details>
  );
}
export function History() {
  const [query, search] = useState("");
  const [term, commit] = useState("");
  const [legacy, select] = useState<Result[]>([]);
  const [version, refresh] = useState(0);
  const [saving, lock] = useState(false);
  const [notice, notify] = useState("");
  async function group() {
    if (
      !window.confirm(
        "Połączyć wybrane wyniki w jeden wniosek? Zachowasz wszystkie obliczenia. W aplikacji nie można później rozdzielić grupy.",
      )
    )
      return;
    lock(true);
    try {
      await api("simulations/group", "POST", { ids: legacy.map((x) => x.id) });
      select([]);
      go(1);
      refresh((i) => i + 1);
      notify("Połączono wybrane wyniki w jeden wniosek.");
    } catch (e) {
      notify(String(e));
    } finally {
      lock(false);
    }
  }
  const [page, go] = useState(1),
    [total, count] = useState(0),
    [list, set] = useState<Result[]>(),
    [error, fail] = useState("");
  useEffect(() => {
    const timer = setTimeout(
      () => {
        go(1);
        commit(query.trim());
      },
      query.trim() ? 220 : 0,
    );
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    let active = true;
    set(undefined);
    fail("");
    api<{ items: Result[]; total: number }>(
      "simulations?page=" + page + "&q=" + encodeURIComponent(term),
    )
      .then((d) => {
        if (active) {
          set(d.items);
          count(d.total);
        }
      })
      .catch((e) => {
        if (active) fail(String(e));
      });
    return () => {
      active = false;
    };
  }, [page, version, term]);
  return (
    <>
      <div className="history-search">
        <Search aria-hidden="true" size={20} />
        <input
          type="search"
          aria-label="Szukaj klienta w historii"
          placeholder="Imię, nazwisko lub nazwa firmy"
          maxLength={150}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            select([]);
            notify("");
          }}
        />
        {query && (
          <button
            type="button"
            className="light"
            onClick={() => {
              search("");
              select([]);
            }}
          >
            Wyczyść
          </button>
        )}
      </div>
      <header aria-live="polite">
        <button disabled={page === 1} onClick={() => go(page - 1)}>
          Poprzednia
        </button>
        Strona {page} z {Math.max(1, Math.ceil(total / 25))} · Liczba wniosków{" "}
        {total}
        <button disabled={page * 25 >= total} onClick={() => go(page + 1)}>
          Następna
        </button>
      </header>
      {notice && <p role="status">{notice}</p>}
      {!!legacy.length && (
        <div className="bar">
          <strong>
            {legacy[0].snapshot.client_name} · wybrano {legacy.length}/25
          </strong>
          <button disabled={saving || legacy.length < 2} onClick={group}>
            Połącz jako warianty
          </button>
          <button className="light" onClick={() => select([])}>
            Anuluj
          </button>
        </div>
      )}
      {error ||
        (!list
          ? "Ładowanie…"
          : !list.length
            ? term
              ? "Nie znaleziono wniosków dla tego klienta."
              : "Brak zapisanych symulacji"
            : list.map((r) => (
                <section key={r.id} className="history-card">
                  <HistoryEntry r={r} />
                  {r.archived && (
                    <label className="legacy-pick">
                      <input
                        type="checkbox"
                        checked={legacy.some((x) => x.id === r.id)}
                        disabled={
                          saving ||
                          (!!legacy.length &&
                            (legacy[0].snapshot.request.client_id !==
                              r.snapshot.request.client_id ||
                              (legacy.length >= 25 &&
                                !legacy.some((x) => x.id === r.id))))
                        }
                        onChange={(e) => {
                          notify("");
                          select(
                            e.target.checked
                              ? [...legacy, r]
                              : legacy.filter((x) => x.id !== r.id),
                          );
                        }}
                      />{" "}
                      Połącz z innymi wynikami tego klienta
                    </label>
                  )}
                </section>
              )))}
    </>
  );
}
export function Simulation({ run }: { run: Run }) {
  const [caseId, startCase] = useState<number>();
  const [mode, goal] = useState("ASSESS");
  const [items, compare] = useState<Result[]>([]);
  const form = useRef<HTMLFormElement>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  function checkLimits() {
    if (!form.current || !product) {
      setWarnings([]);
      return;
    }
    const values = data(form.current);
    const notices: string[] = [];
    // Compare normalized decimal strings, keeping all financial arithmetic on the server.
    const normalize = (s: string) => s.replace(/^0+(?=\d)/, "").split(".");
    const [left, cents = ""] = normalize(values.requested_amount || "0");
    const [right, limit = ""] = normalize(String(product.max_amount));
    if (
      left.length > right.length ||
      (left.length === right.length &&
        (left > right ||
          (left === right && cents.padEnd(2, "0") > limit.padEnd(2, "0"))))
    )
      notices.push(
        "Kwota przekracza limit produktu " + money(product.max_amount) + ".",
      );
    if (Number(values.term_months) > Number(product.max_term_months))
      notices.push(
        "Okres przekracza limit produktu (" +
          product.max_term_months +
          " mies.).",
      );
    const step: Record<string, number> = {
      QUARTERLY: 3,
      SEMIANNUAL: 6,
      ANNUAL: 12,
    };
    const interval = step[values.frequency];
    if (interval && Number(values.term_months) % interval)
      notices.push(
        "Wybierz okres będący wielokrotnością " + interval + " mies.",
      );
    setWarnings(notices);
  }

  function apply(change: Alternative) {
    const current = form.current;
    if (!current) return;
    const amount = current.elements.namedItem("requested_amount");
    const term = current.elements.namedItem("term_months");
    if (!(term instanceof HTMLInputElement)) return;
    const down = current.elements.namedItem("down_payment");
    if (change.down_payment && down instanceof HTMLInputElement)
      down.value = change.down_payment.replace(".", ",");
    if (change.requested_amount && amount instanceof HTMLInputElement)
      amount.value = change.requested_amount.replace(".", ",");
    term.value = String(change.term_months);
    checkLimits();
    current.requestSubmit();
  }
  const [client, choose] = useState<Row>();
  const [draft, setDraft] = useState<Row>({});
  const [editing, edit] = useState(false);
  const [revision, refresh] = useState(0);
  const [saved, confirmSave] = useState(false);
  const [day, setDay] = useState(today);
  useEffect(() => {
    const timer = setInterval(() => setDay(today()), 30000);
    return () => clearInterval(timer);
  }, []);
  const products = useRows("simulations/products?day=" + day);
  useEffect(() => {
    compare([]);
    startCase(undefined);
  }, [client?.id]);
  const [pid, offer] = useState(""),
    [rate, setRate] = useState(""),
    [result, set] = useState<Result>();
  const eligible = products.rows.filter(
    (x) =>
      client &&
      !client.area_blocked &&
      (!x.members_only || client.member) &&
      ((x.product_category === "AGRICULTURAL" && client.farmer) ||
        (x.audience === "COMPANY" ? client.nip : client.pesel)),
  );
  const product = eligible.find((x) => String(x.id) === pid);
  useEffect(() => {
    checkLimits();
    if (pid && !product && !products.loading && !products.error) {
      offer("");
      setRate("");
      set(undefined);
    }
  }, [product, mode, products.loading]);
  const rateFor = useProductRates(
    rate === "VARIABLE" && product
      ? "product-rates?product_id=" +
          pid +
          "&client_id=" +
          client?.id +
          "&revision=" +
          revision
      : "",
  );
  const select = (x: Row | undefined) => {
    confirmSave(false);
    if (x) {
      run(async () => choose(await api<Row>("simulations/clients/" + x.id)));
    } else choose(undefined);
    offer("");
    setRate("");
    set(undefined);
  };
  return (
    <>
      {editing && (
        <Editor
          advisor
          client
          row={client ?? draft}
          chooseExisting={(row) => {
            choose(row);
            offer("");
            setRate("");
            set(undefined);
            refresh((n) => n + 1);
            edit(false);
            confirmSave(false);
            window.scrollTo(0, 0);
          }}
          run={run}
          close={() => {
            edit(false);
            if (!client)
              requestAnimationFrame(() =>
                document.getElementById("client-search")?.focus(),
              );
          }}
          done={(row) => {
            choose(row);
            if (
              product &&
              !(
                (product.product_category === "AGRICULTURAL" && row.farmer) ||
                (product.audience === "COMPANY" ? row.nip : row.pesel)
              )
            ) {
              offer("");
              setRate("");
            }
            set(undefined);
            refresh((n) => n + 1);
            edit(false);
            confirmSave(true);
          }}
        />
      )}
      <div hidden={editing}>
        <div className="grid">
          <section>
            <header>
              <h2>Wniosek {caseId ? "nr " + caseId : ""}</h2>
              {caseId && (
                <button
                  type="button"
                  className="light"
                  onClick={() => {
                    startCase(undefined);
                    set(undefined);
                    compare([]);
                  }}
                >
                  Nowy wniosek
                </button>
              )}
            </header>
            {caseId && (
              <small>
                Kolejne obliczenia zapiszą się jako warianty tego wniosku. Nowy
                wniosek zachowa wpisane parametry.
              </small>
            )}
            {products.error}
            <form
              ref={form}
              onChange={() => {
                set(undefined);
                checkLimits();
              }}
              onSubmit={(e) => {
                e.preventDefault();
                if (!client || !product) return;
                set(undefined);
                const body = data(e.currentTarget),
                  overrides: Row = {};
                for (const k of [
                  "monthly_income",
                  "annual_income",
                  "living_costs",
                  "credit_limits",
                  "monthly_obligations",
                ]) {
                  if (body[k] && body[k] !== String(client[k]))
                    overrides[k] = body[k];
                  delete body[k];
                }
                run(async () => {
                  const saved = await api<Result>(
                    "simulations/evaluate",
                    "POST",
                    {
                      ...body,
                      case_id: caseId,
                      client_id: client.id,
                      product_id: product.id,
                      overrides: Object.keys(overrides).length
                        ? overrides
                        : undefined,
                    },
                  );
                  startCase(saved.case_id);
                  set(saved);
                });
              }}
            >
              <ClientSearch
                key={revision}
                client={client}
                choose={select}
                add={(row) => {
                  setDraft(row);
                  edit(true);
                  window.scrollTo(0, 0);
                }}
                edit={() => {
                  edit(true);
                  confirmSave(false);
                  window.scrollTo(0, 0);
                }}
              />
              {saved && <p role="status">Zapisano dane klienta w kartotece.</p>}
              {client && (
                <details
                  key={String(client.id) + "-" + revision}
                  open={!!client.missing_credit_data}
                >
                  <summary>
                    Dane finansowe wnioskodawcy · tylko dla tej symulacji
                  </summary>
                  <Budget r={client} />
                </details>
              )}
              <label>
                Cel symulacji
                <select
                  name="mode"
                  value={mode}
                  onChange={(e) => goal(e.target.value)}
                >
                  {["ASSESS", "MAXIMUM", "TARGET"].map((v) => (
                    <option key={v} value={v}>
                      {pl(v)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Produkt
                <select
                  required
                  disabled={!client || !!client.area_blocked}
                  value={pid}
                  onChange={(e) => {
                    offer(e.target.value);
                    const x = products.rows.find(
                      (x) => String(x.id) === e.target.value,
                    );
                    setRate(
                      x?.rate_type === "BOTH"
                        ? "FIXED"
                        : String(x?.rate_type ?? ""),
                    );
                  }}
                >
                  <option value="">
                    {!client
                      ? "Najpierw wybierz wnioskodawcę"
                      : eligible.length
                        ? "Wybierz produkt"
                        : "Brak dostępnych produktów"}
                  </option>
                  {eligible.map((x) => (
                    <option key={String(x.id)} value={String(x.id)}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
              {product && (
                <div key={pid}>
                  <p>
                    Maksymalna kwota {money(product.max_amount)} · maksymalny
                    okres {product.max_term_months} mies.
                  </p>
                  {product.valid_until && (
                    <p>Oferta dostępna do {product.valid_until} włącznie.</p>
                  )}
                  {product.product_category === "AGRICULTURAL" && (
                    <label>
                      Częstotliwość spłat
                      <select name="frequency">
                        {["MONTHLY", "QUARTERLY", "SEMIANNUAL", "ANNUAL"].map(
                          (v) => (
                            <option key={v} value={v}>
                              {pl(v)}
                            </option>
                          ),
                        )}
                      </select>
                      <small>
                        Okres w miesiącach musi obejmować pełne okresy spłaty.
                        Dochód i wydatki przeliczamy na okres jednej raty.
                      </small>
                    </label>
                  )}
                  {product.product_category === "MORTGAGE" && (
                    <>
                      {mode === "ASSESS" && (
                        <Field
                          k="purchase_price"
                          title="Cena zakupu nieruchomości (zł)"
                        />
                      )}
                      <Field
                        k="down_payment"
                        title="Wniesiony wkład własny (zł)"
                      />
                      <p>
                        Minimum {percent(product.min_down_payment_pct)} wartości
                        zakupu.{" "}
                        {mode === "ASSESS"
                          ? "Kwota kredytu wynika z ceny pomniejszonej o wkład."
                          : "Wyliczymy maksymalną cenę zakupu przy tym wkładzie."}
                      </p>
                    </>
                  )}
                  <div className="fields">
                    {["rate_type", "repayment"].map((k) => (
                      <label key={k}>
                        {k === "rate_type" ? "Oprocentowanie" : "Raty"}
                        <select
                          name={k}
                          onChange={(e) => {
                            if (k === "rate_type") setRate(e.target.value);
                          }}
                        >
                          {(product[k] === "BOTH"
                            ? k === "rate_type"
                              ? ["FIXED", "VARIABLE"]
                              : ["ANNUITY", "EQUAL_PRINCIPAL"]
                            : [String(product[k])]
                          ).map((x) => (
                            <option key={x} value={x}>
                              {pl(x)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  {rate === "FIXED" ? (
                    <p>
                      Oprocentowanie stałe w skali roku{" "}
                      {percent(
                        client?.member
                          ? product.member_fixed_pct
                          : product.fixed_pct,
                      )}
                      {client?.member &&
                        product.member_fixed_discount_pp &&
                        !/^0([.]0+)?$/.test(
                          String(product.member_fixed_discount_pp),
                        ) && (
                          <strong>
                            {" "}
                            · obniżka członkowska{" "}
                            {pl(product.member_fixed_discount_pp)} p.p.
                          </strong>
                        )}
                    </p>
                  ) : (
                    <VariableRate
                      product={product}
                      rate={rateFor(product.id)}
                      details
                    />
                  )}
                </div>
              )}
              <div className="fields">
                {mode === "ASSESS" &&
                  product?.product_category !== "MORTGAGE" && (
                    <Field
                      key="amount"
                      k="requested_amount"
                      title="Kwota kredytu (zł)"
                    />
                  )}
                {mode === "TARGET" && (
                  <Field
                    key="target"
                    k="target_payment"
                    title="Maksymalna rata bez bufora (zł)"
                  />
                )}
                <Field
                  k="term_months"
                  title="Okres kredytowania (mies.)"
                  kind="int"
                />
              </div>
              {warnings.map((msg) => (
                <p className="warn" key={msg}>
                  {msg}
                </p>
              ))}
              <Field
                k="start_date"
                title="Data wypłaty"
                kind="date"
                r={{ start_date: today() }}
              />
              <button className="full" disabled={!client || !product}>
                {mode === "ASSESS" ? "Oblicz zdolność" : "Oblicz kwotę kredytu"}
              </button>
            </form>
          </section>
          <section className="result" aria-live="polite">
            {result ? (
              <>
                <small>Wariant {result.variant_number}</small>
                <Decision r={result} apply={apply} />
                {result.payment_count && (
                  <button
                    className="proposal"
                    disabled={
                      items.length >= 3 || items.some((x) => x.id === result.id)
                    }
                    onClick={() => compare([...items, result])}
                  >
                    {items.some((x) => x.id === result.id)
                      ? "Dodano do porównania"
                      : items.length >= 3
                        ? "Porównujesz już 3 warianty"
                        : "Dodaj do porównania"}
                  </button>
                )}
              </>
            ) : (
              <>
                <h2>Podsumowanie</h2>
                <p>
                  Wybierz klienta i warunki kredytu, aby sprawdzić ratę i
                  dostępny budżet.
                </p>
              </>
            )}
          </section>
        </div>
        <Comparison items={items} change={compare} />
      </div>
      <footer>
        Wynik służy do wstępnej rozmowy z klientem. Przed potwierdzeniem oferty
        bank musi zweryfikować dane i ocenić wniosek.
      </footer>
    </>
  );
}
