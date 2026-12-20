export type Row = Record<string, string | number | boolean | null>;
export type Alternative = {
  label: string;
  term_months: number;
  requested_amount?: string;
  down_payment?: string;
};
export type Result = {
  age_notice?: string;
  limit_charge?: string;
  required_surplus?: string;
  area_notice?: string;
  area_status?: string;
  member_discount_pp?: string;
  effective_margin_pp?: string;
  case_id?: number;
  variant_count?: number;
  variant_statuses?: Result["status"][];
  variant_number?: number;
  archived?: boolean;
  amount?: string;
  total_interest?: string;
  total_paid?: string;
  payment_count?: number;
  period_months?: number;
  period_income?: string;
  living_costs?: string;
  reserve?: string;
  max_payment?: string;
  ltv_pct?: string;
  purchase_price?: string;
  retirement_notice?: string;
  end_date?: string;
  required_down_payment?: string;
  down_payment_pct?: string;
  alternatives?: Alternative[];
  id: number;
  status: "ELIGIBLE" | "NOT_ELIGIBLE" | "CONDITIONAL";
  reasons: string[];
  nominal_payment?: string;
  stressed_payment?: string;
  disposable_income?: string;
  ratio_type: string;
  expenses?: string;
  available?: string;
  ratio_pct?: string;
  max_ratio_pct?: string;
  nominal_pct?: string;
  stressed_pct?: string;
  buffer_pp?: string;
  suggestions?: string[];
  ratio: string;
  max_ratio: string;
  max_available?: string;
  created_at: string;
  snapshot: {
    client_name: string;
    quote?: Quote;
    product: Row;
    request: Row;
    client: Row;
  };
};
export async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  const upload = data instanceof FormData;
  const res = await fetch("/api/" + path, {
    method,
    headers: {
      "X-Simulator": "local",
      ...(upload ? {} : { "Content-Type": "application/json" }),
    },
    body: upload ? data : JSON.stringify(data),
  });
  if (res.status === 401 && res.headers.get("X-Access-Expired")) {
    window.location.replace("/login");
    throw Error("Sesja wygasła.");
  }
  if (res.status === 401 && path !== "admin/login")
    window.dispatchEvent(new Event("admin-expired"));
  if (res.status === 204) return undefined as T;
  if (!res.headers.get("content-type")?.includes("json"))
    throw Error("Sprawdź połączenie z API");
  const body = await res.json();
  if (!res.ok)
    throw Error(
      Array.isArray(body.detail)
        ? body.detail
            .map(
              (e: { loc: string[]; msg: string }) =>
                e.loc.slice(1).join(".") + " " + e.msg,
            )
            .join(" • ")
        : body.detail,
    );
  return body;
}
// Format Decimal strings without converting money to a JS number.
export function money(value: Row[string] | undefined, unit = true) {
  if (value == null || value === "") return "—";
  const [whole, fraction = ""] = String(value).split(".");
  return (
    whole.replace(/(\d)(?=(\d{3})+$)/g, "$1\u00a0") +
    "," +
    fraction.padEnd(2, "0") +
    (unit ? "\u00a0zł" : "")
  );
}
export const outcomeLabels = {
  ELIGIBLE: "Pozytywna",
  NOT_ELIGIBLE: "Negatywna",
  CONDITIONAL: "Warunkowa",
};
export type Quote = {
  day: string;
  values: Record<string, string>;
  source: string;
};
export type Run = (job: () => Promise<void>) => void;
