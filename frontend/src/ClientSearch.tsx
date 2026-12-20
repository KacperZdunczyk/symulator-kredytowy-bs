import { useEffect, useRef, useState } from "react";
import { Search, UserRound, Building2, Check, UserPlus } from "lucide-react";
import { money, type Row } from "./api";
import { useRows } from "./Catalog";

export function ClientSearch({
  client,
  choose,
  edit,
  add,
}: {
  add: (draft: Row) => void;
  edit: () => void;
  client?: Row;
  choose: (row?: Row) => void;
}) {
  const [query, search] = useState(""),
    [term, commit] = useState(""),
    [open, show] = useState(false),
    [active, highlight] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const { rows, error, loading } = useRows(
    "simulations/clients?q=" + encodeURIComponent(term),
  );
  useEffect(() => {
    const timer = setTimeout(() => commit(query.trim()), 180);
    return () => clearTimeout(timer);
  }, [query]);
  const waiting = loading || term !== query.trim();
  const matches = waiting ? [] : rows;
  useEffect(() => {
    if (open && active >= 0)
      document
        .getElementById("client-option-" + active)
        ?.scrollIntoView({ block: "nearest" });
  }, [active, open]);
  function pick(row: Row) {
    choose(row);
    search("");
    commit("");
    show(false);
    highlight(-1);
  }
  if (client)
    return (
      <div className="selected-client">
        <div className="card-title">
          <Check size={19} />
          <strong>{client.label}</strong>
        </div>
        <div>
          {client.farmer
            ? "Rolnik indywidualny"
            : client.nip
              ? client.pesel
                ? "JDG"
                : "Firma"
              : "Osoba fizyczna"}
        </div>
        <strong>
          {client.member ? "Członek banku" : "Brak członkostwa w banku"}
        </strong>
        {client.area_notice && (
          <div
            role="status"
            className={client.area_status === "IN" ? "" : "warn"}
          >
            {client.area_notice}
          </div>
        )}
        {client.nip && client.pesel && client.company_name && (
          <div>
            Właściciel · {client.first_name} {client.last_name}
          </div>
        )}
        <div className="bar">
          {client.home_region && <span>Woj. {client.home_region}</span>}
          {client.pesel && <span>PESEL {client.pesel}</span>}
          {client.nip && <span>NIP {client.nip}</span>}
        </div>
        <dl className="client-budget">
          <div>
            <dt>Dochód netto {client.farmer ? "roczny" : "miesięczny"}</dt>
            <dd>
              {money(
                client.farmer ? client.annual_income : client.monthly_income,
              )}
            </dd>
          </div>
          <div>
            <dt>Koszty utrzymania miesięcznie</dt>
            <dd>{money(client.living_costs)}</dd>
          </div>
          <div>
            <dt>Zobowiązania miesięczne</dt>
            <dd>{money(client.monthly_obligations)}</dd>
          </div>
          <div>
            <dt>Przyznane limity</dt>
            <dd>{money(client.credit_limits)}</dd>
          </div>
        </dl>
        <div className="bar">
          <button type="button" onClick={edit}>
            Edytuj dane klienta
          </button>
          <button
            type="button"
            className="light"
            onClick={() => {
              choose();
              search("");
              commit("");
              show(true);
              highlight(-1);
              requestAnimationFrame(() => input.current?.focus());
            }}
          >
            Zmień klienta
          </button>
        </div>
      </div>
    );
  return (
    <div
      className="lookup"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          show(false);
          highlight(-1);
        }
      }}
    >
      <label htmlFor="client-search">Wnioskodawca</label>
      <div className="client-picker">
        <div className="searchbox">
          <Search size={19} />
          <input
            id="client-search"
            ref={input}
            role="combobox"
            aria-controls="clients-list"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-activedescendant={
              active >= 0 ? "client-option-" + active : undefined
            }
            placeholder="Nazwisko, firma, PESEL lub NIP"
            autoComplete="off"
            value={query}
            onFocus={() => show(true)}
            onClick={() => show(true)}
            onChange={(e) => {
              search(e.target.value);
              show(true);
              highlight(-1);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                show(false);
                highlight(-1);
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                show(true);
                if (matches.length)
                  highlight(
                    e.key === "ArrowDown"
                      ? (active + 1) % matches.length
                      : active <= 0
                        ? matches.length - 1
                        : active - 1,
                  );
              }
              if (e.key === "Enter") {
                e.preventDefault();
                if (open && matches.length) pick(matches[Math.max(0, active)]);
                else show(true);
              }
            }}
          />
        </div>
        <button
          className="add-client"
          type="button"

          onClick={() => {
            const digits = query.trim().replace(/[ -]/g, "");
            add(
              /^\d{11}$/.test(digits)
                ? { pesel: digits }
                : /^\d{10}$/.test(digits)
                  ? { nip: digits }
                  : {},
            );
          }}
        >
          <UserPlus aria-hidden="true" /> Dodaj klienta
        </button>
      </div>
      {open && (
        <div className="matches">
          <div role="status">
            {waiting
              ? "Wyszukiwanie…"
              : error
                ? "Nie udało się pobrać klientów."
                : !matches.length
                  ? "Nie znaleziono klienta."
                  : term
                    ? "Wyniki wyszukiwania"
                    : "Ostatnio dodani klienci"}
          </div>
          <div role="listbox" id="clients-list" aria-label="Wnioskodawcy">
            {matches.map((r, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                key={String(r.id)}
                id={"client-option-" + i}
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
              >
                {r.nip ? <Building2 size={18} /> : <UserRound size={18} />}
                <div>
                  <strong>
                    {r.label}
                    {r.farmer ? " · Rolnik" : ""}
                  </strong>
                  <div>
                    {r.nip && r.pesel ? (
                      <>
                        <div>
                          JDG
                          {r.company_name &&
                            " · " + r.first_name + " " + r.last_name}
                        </div>
                        PESEL {r.pesel} · NIP {r.nip}
                      </>
                    ) : r.nip ? (
                      "NIP " + r.nip
                    ) : (
                      "PESEL " + r.pesel
                    )}
                  </div>
                </div>
                {r.missing_credit_data && <small>Uzupełnij dane</small>}
              </button>
            ))}
          </div>
          {matches.length === 25 && (
            <div>Wyświetlono 25 pozycji. Doprecyzuj wyszukiwanie.</div>
          )}
        </div>
      )}
    </div>
  );
}
