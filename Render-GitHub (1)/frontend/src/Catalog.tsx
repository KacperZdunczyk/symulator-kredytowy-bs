import { VariableRate, useProductRates } from "./ProductRates";
import { FileUp } from "lucide-react";
import { useEffect, useState } from "react";
import { api, money, type Run, type Row } from "./api";
import { Editor, pl, percent } from "./Fields";
export function useRows(path: string) {
  const [loading, pending] = useState(true);
  const [rows, set] = useState<Row[]>([]),
    [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    pending(true);
    fail("");
    set([]);
    api<Row[]>(path)
      .then((r) => {
        if (active) set(r);
      })
      .catch((e) => {
        if (active) fail(String(e));
      })
      .finally(() => {
        if (active) pending(false);
      });
    return () => {
      active = false;
    };
  }, [path]);
  return { rows, error, loading };
}
type Report = {
  created: number;
  updated: number;
  errors: { line: number; message: string }[];
  rows: Row[];
  preview: boolean;
};
function Table({
  rows,
  client,
  edit,
  remove,
}: {
  rows: Row[];
  client: boolean;
  edit?: (r: Row) => void;
  remove?: (r: Row) => void;
}) {
  const rateFor = useProductRates(
    !client && edit && rows.some((r) => r.rate_type !== "FIXED")
      ? "product-rates"
      : "",
  );
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {!edit && (
              <>
                <th>Wiersz</th>
                <th>Status</th>
              </>
            )}
            {(client
              ? [
                  "Klient",
                  "PESEL / NIP",
                  "Dochód netto",
                  "Zobowiązania miesięczne",
                  "Dane",
                ]
              : ["Nazwa produktu", "Kategoria", "Dostępność", "Oprocentowanie"]
            ).map((x) => (
              <th key={x}>{x}</th>
            ))}
            {edit && <th>Akcje</th>}
          </tr>
        </thead>
        <tbody>
          {!rows.length && (
            <tr>
              <td colSpan={(client ? 6 : 5) + (edit ? 0 : 1)}>
                Brak pozycji do wyświetlenia.
              </td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={String(r.line ?? r.id)}>
              {!edit && (
                <>
                  <td>{r.line}</td>
                  <td>
                    <span className={"import-status " + r.action}>
                      {r.action === "created" ? "Nowy" : "Zmiana"}
                    </span>
                  </td>
                </>
              )}
              {client ? (
                <>
                  <td>
                    <strong>
                      {r.company_name ?? r.first_name + " " + r.last_name}
                    </strong>
                  </td>
                  <td>
                    {r.nip && r.pesel ? (
                      <>
                        JDG · {r.pesel}
                        <br />
                        NIP {r.nip}
                      </>
                    ) : (
                      (r.nip ?? r.pesel)
                    )}
                  </td>
                  <td>
                    {money(r.farmer ? r.annual_income : r.monthly_income)}
                    {r.farmer ? " / rok · rolnik" : ""}
                  </td>
                  <td>{money(r.monthly_obligations)}</td>
                  <td>
                    {r.member && <strong>Członek banku · </strong>}
                    {r.missing_credit_data ? "Do uzupełnienia" : "Kompletne"}
                  </td>
                </>
              ) : (
                <>
                  <td>
                    <strong>{r.name}</strong>
                    {r.members_only && <div>Tylko dla członków</div>}
                    {[
                      ["member_fixed_discount_pp", "Oprocentowanie stałe"],
                      ["member_margin_discount_pp", "Marża"],
                    ].map(([key, title]) =>
                      r[key] && !/^0([.]0+)?$/.test(String(r[key])) ? (
                        <div key={key}>
                          {title} dla członków −{pl(r[key])} p.p.
                        </div>
                      ) : null,
                    )}
                  </td>
                  <td>{pl(r.product_category)}</td>
                  <td>
                    {r.availability && <strong>{pl(r.availability)}</strong>}
                    {r.valid_from && <div>od {r.valid_from}</div>}
                    {r.valid_until && <div>do {r.valid_until}</div>}
                    {!r.valid_from && !r.valid_until && <div>Bezterminowo</div>}
                  </td>
                  <td>
                    {r.rate_type !== "VARIABLE" && (
                      <>
                        Stałe {percent(r.fixed_pct)}
                        <br />
                      </>
                    )}
                    {r.rate_type !== "FIXED" &&
                      (edit ? (
                        <VariableRate product={r} rate={rateFor(r.id)} />
                      ) : (
                        <>
                          Zmienne · {pl(r.tenor)} + {pl(r.margin_pp)} p.p.
                        </>
                      ))}
                  </td>
                </>
              )}
              {edit && (
                <td>
                  <button className="light" onClick={() => edit(r)}>
                    Edytuj
                  </button>
                  <button className="light" onClick={() => remove?.(r)}>
                    Usuń
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Catalog({ client, run }: { client: boolean; run: Run }) {
  const [receipt, confirmImport] = useState<Report>();
  const [inputVersion, resetFile] = useState(0);
  const [importing, showImport] = useState(false);
  const path = client ? "clients" : "products";
  const [page, setPage] = useState(1),
    [query, search] = useState(""),
    [version, bump] = useState(0);
  const { rows, error } = useRows(
    path +
      "?page=" +
      page +
      "&q=" +
      encodeURIComponent(query) +
      "&refresh=" +
      version,
  );
  const [file, pick] = useState<File>(),
    [report, set] = useState<Report>(),
    [editing, edit] = useState<Row>();
  function refresh() {
    setPage(1);
    bump((x) => x + 1);
    edit(undefined);
  }
  function upload(preview: boolean) {
    if (!file) return;
    const body = new FormData();
    body.append("file", file);
    run(async () => {
      const response = await api<Report>(
        path + "/import-csv?preview=" + preview,
        "POST",
        body,
      );
      if (preview) {
        set(response);
        return;
      }
      confirmImport(response);
      set(undefined);
      pick(undefined);
      resetFile((i) => i + 1);
      showImport(false);
      search("");
      refresh();
      window.scrollTo(0, 0);
    });
  }
  return (
    <>
      {receipt && (
        <section className="receipt" role="status">
          <header>
            <strong>
              {receipt.errors.length
                ? "Import zakończony z błędami."
                : "Poprawnie zaimportowano dane."}{" "}
              Dodano {receipt.created} · zaktualizowano {receipt.updated} ·
              pominięto {receipt.errors.length}.
            </strong>
            <button className="light" onClick={() => confirmImport(undefined)}>
              Zamknij
            </button>
          </header>
          {!!receipt.errors.length && (
            <details>
              <summary>Pokaż błędy importu</summary>
              {receipt.errors.slice(0, 100).map((e) => (
                <p key={e.line}>
                  Wiersz {e.line} — {e.message}
                </p>
              ))}
            </details>
          )}
        </section>
      )}
      {editing && (
        <Editor
          key={String(editing.id)}
          client={client}
          row={editing}
          run={run}
          done={refresh}
          close={() => edit(undefined)}
        />
      )}
      <section>
        <header>
          {client ? (
            <input
              type="search"
              aria-label="Wyszukaj klienta"
              placeholder="Nazwisko, firma, PESEL lub NIP"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                setPage(1);
              }}
            />
          ) : (
            <input
              type="search"
              aria-label="Wyszukaj produkt"
              placeholder="Nazwa produktu lub kategoria"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          )}
          <div className="bar">
            <button
              className="import-trigger"
              aria-expanded={importing}
              aria-controls="csv-import"
              onClick={() => {
                confirmImport(undefined);
                showImport(!importing);
              }}
            >
              <FileUp />
              {importing ? "Zamknij import" : "Importuj CSV"}
            </button>
            <button onClick={() => edit({})}>
              {client ? "Dodaj klienta" : "Dodaj produkt"}
            </button>
          </div>
        </header>
        <div className="import-panel" id="csv-import" hidden={!importing}>
          <header>
            <small>Do 50 MB</small>
          </header>
          <div className="bar">
            <input
              key={inputVersion}
              type="file"
              accept=".csv"
              onChange={(e) => {
                pick(e.target.files?.[0]);
                set(undefined);
              }}
            />
            <button disabled={!file} onClick={() => upload(true)}>
              Podgląd
            </button>
            {report && (
              <button className="light" onClick={() => set(undefined)}>
                Zamknij podgląd
              </button>
            )}
          </div>
          {report && (
            <>
              <p>
                {report.preview ? "Podgląd" : "Zapisano"} · nowe{" "}
                {report.created} · aktualizacje {report.updated} · błędy{" "}
                {report.errors.length}
              </p>
              <div className="scroll">
                {report.errors.slice(0, 100).map((e) => (
                  <p className="warn" key={e.line}>
                    Wiersz {e.line} — {e.message}
                  </p>
                ))}
              </div>
              {report.created + report.updated + report.errors.length > 100 && (
                <p>Pokazano do 100 poprawnych wierszy i do 100 błędów.</p>
              )}
              <Table rows={report.rows} client={client} />
              {report.preview && (
                <button
                  disabled={!report.rows.length}
                  onClick={() => upload(false)}
                >
                  Zapisz poprawne wiersze
                </button>
              )}
            </>
          )}
        </div>
        {error || (
          <Table
            rows={
              client
                ? rows
                : rows.filter((r) =>
                    [r.name, pl(r.product_category)]
                      .join(" ")
                      .toLocaleLowerCase("pl")
                      .includes(query.trim().toLocaleLowerCase("pl")),
                  )
            }
            client={client}
            edit={(r) => {
              edit(r);
              window.scrollTo(0, 0);
            }}
            remove={(r) => {
              if (
                confirm(
                  client
                    ? "Usunąć klienta „" +
                        r.label +
                        "” z kartoteki? Zapisane symulacje pozostaną w historii."
                    : "Usunąć produkt „" +
                        r.name +
                        "” z katalogu? Zapisane symulacje pozostaną w historii.",
                )
              )
                run(async () => {
                  await api(path + "/" + r.id, "DELETE");
                  refresh();
                });
            }}
          />
        )}
        {client && (
          <div className="bar">
            <button disabled={page === 1} onClick={() => setPage(page - 1)}>
              Poprzednia
            </button>
            {page}
            <button
              disabled={rows.length < 25}
              onClick={() => setPage(page + 1)}
            >
              Następna
            </button>
          </div>
        )}
      </section>
    </>
  );
}
