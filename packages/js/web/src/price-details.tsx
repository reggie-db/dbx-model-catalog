import type { CatalogModel } from "@dbx-tools/dbx-model-catalog/browser";
import { formatPrice, titleCase } from "./format.js";

export function PriceDetails({ model }: { model: CatalogModel }) {
  const prices = Object.entries(model.average_price);
  if (!prices.length) return <p className="muted">No normalized price published.</p>;

  const units = [...new Set(prices.map(([, price]) => price.unit))];
  return <div className="price-tables">{units.map(unit => {
    const unitPrices = prices.filter(([, price]) => price.unit === unit);
    const currencies = unitPrices.map(([currency]) => currency);
    const rateNames = [...new Set(unitPrices.flatMap(([, price]) => Object.keys(price.rates)))];
    const groups: Array<{
      context: string;
      key: string;
      plan: string;
      rows: Array<{ meter: string; rateName: string }>;
    }> = [];

    for (const rateName of rateNames) {
      const dimension = priceDimension(rateName);
      const key = `${dimension.plan}:${dimension.context}`;
      const current = groups.at(-1);
      const group = current?.key === key
        ? current
        : { ...dimension, key, rows: [] };
      if (group !== current) groups.push(group);
      group.rows.push({ meter: dimension.meter, rateName });
    }

    return (
      <div className="price-group" key={unit}>
        <p className="price-unit">{titleCase(unit)}</p>
        <p className="price-scroll-hint">Scroll table for rates →</p>
        <div className="price-table-scroll" role="region" tabIndex={0} aria-label={`${titleCase(unit)} pricing table`}>
          <table className="price-table">
            <thead>
              <tr>
                <th scope="col">Plan</th>
                <th scope="col">Context</th>
                <th scope="col">Meter</th>
                {currencies.map(currency => <th className="price-currency" scope="col" key={currency}>{currency}</th>)}
              </tr>
            </thead>
            <tbody>
              {groups.flatMap((group, groupIndex) => group.rows.map((row, rowIndex) => (
                <tr key={`${group.key}-${groupIndex}-${row.rateName}`}>
                  {rowIndex === 0 ? <th scope="rowgroup" rowSpan={group.rows.length}>{group.plan}</th> : null}
                  {rowIndex === 0 ? <th scope="rowgroup" rowSpan={group.rows.length}>{group.context}</th> : null}
                  <td>{row.meter}</td>
                  {unitPrices.map(([currency, price]) => (
                    <td className="price-number" key={currency}>{formatPrice(price.rates[row.rateName])}</td>
                  ))}
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      </div>
    );
  })}</div>;
}

function priceDimension(rateName: string) {
  let value = rateName;
  let plan = "Standard";
  let context = "Any";

  if (value.startsWith("priority_pay_per_token_")) {
    plan = "Priority";
    value = value.slice("priority_pay_per_token_".length);
  }
  if (value.startsWith("short_context_")) {
    context = "Short";
    value = value.slice("short_context_".length);
  } else if (value.startsWith("long_context_")) {
    context = "Long";
    value = value.slice("long_context_".length);
  }

  const meter = titleCase(value)
    .replace(" Tokens ", " ")
    .replace(" 1hr", " (1 hr)");
  return { context, meter, plan };
}
