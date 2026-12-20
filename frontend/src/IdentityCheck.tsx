import { useEffect, useState } from "react";
import { api, type Row, type Run } from "./api";

type Match = { id: number; label: string; matched: string[] };
type Response = { key: string; rows: Match[]; failed?: boolean };

export function useIdentityCheck(
  enabled: boolean,
  type: string,
  row: Row,
  advisor: boolean,
) {
  const [pesel, setPesel] = useState(String(row.pesel ?? ""));
  const [nip, setNip] = useState(String(row.nip ?? ""));
  const [response, setResponse] = useState<Response>();
  const [attempt, retry] = useState(0);
  const p =
    enabled && type !== "COMPANY" && /^\d{11}$/.test(pesel) ? pesel : "";
  const n =
    enabled && type !== "PERSON" && type !== "FARMER" && /^\d{10}$/.test(nip)
      ? nip
      : "";
  const path = advisor ? "simulations/clients/lookup" : "clients/lookup";
  const excludeId = row.id;
  const key = p || n ? [path, excludeId, p, n, attempt].join(":") : "";
  useEffect(() => {
    let active = true;
    setResponse(undefined);
    if (key)
      api<Match[]>(path, "POST", {
        exclude_id: excludeId,
        pesel: p || undefined,
        nip: n || undefined,
      })
        .then((rows) => {
          if (active) setResponse({ key, rows });
        })
        .catch(() => {
          if (active) setResponse({ key, rows: [], failed: true });
        });
    return () => {
      active = false;
    };
  }, [key, p, n, path, excludeId]);
  const result = response?.key === key ? response : undefined;
  const blocked = Boolean(
    key && (!result || result.failed || result.rows.length),
  );
  return {
    blocked,
    pesel,
    nip,
    setPesel,
    setNip,
    key,
    result,
    retry: () => retry((v) => v + 1),
  };
}

export function IdentityCheck({
  check,
  run,
  choose,
}: {
  check: ReturnType<typeof useIdentityCheck>;
  run: Run;
  choose?: (row: Row) => void;
}) {
  const { key, result, retry } = check;
  if (!key) return null;
  if (!result) return <p role="status">Sprawdzanie kartoteki…</p>;
  if (result.failed)
    return (
      <div role="alert">
        Nie udało się sprawdzić kartoteki.{" "}
        <button type="button" onClick={retry}>
          Spróbuj ponownie
        </button>
      </div>
    );
  if (!result.rows.length) return null;
  return (
    <div className="identity-match" role="status">
      <strong>
        {result.rows.length > 1
          ? "Podane numery wskazują różne kartoteki. Sprawdź oba numery."
          : "Podany numer jest już przypisany do innego wpisu w kartotece."}
      </strong>
      {result.rows.map((m) => (
        <div key={m.id} className="bar">
          <div>
            {m.label} · zgodny {m.matched.join(" i ")}
          </div>
          {choose && (
            <button
              type="button"
              onClick={() =>
                run(async () =>
                  choose(await api<Row>("simulations/clients/" + m.id)),
                )
              }
            >
              Wybierz do wniosku
            </button>
          )}
        </div>
      ))}
      {choose ? (
        <small>
          Wniosek użyje danych z kartoteki. Zmiany wpisane w tym formularzu nie
          zostaną zapisane.
        </small>
      ) : (
        <small>
          Sprawdź dane klienta. Aby zapisać formularz, popraw powtarzający się
          numer.
        </small>
      )}
    </div>
  );
}
