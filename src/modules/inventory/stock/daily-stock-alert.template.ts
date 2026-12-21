export interface DailyStockCategoryRow {
  location: string;
  category: string;
  branch: string;
  reachedBuffer: number;
  reachedMinimum: number;
  belowMinimum: number;
  zeroStock: number;
  totalAffected: number;
}

export interface DailyStockStoreTotal {
  location: string;
  branch: string;
  reachedBuffer: number;
  reachedMinimum: number;
  belowMinimum: number;
  zeroStock: number;
  totalAffected: number;
}

export interface DailyStockReportData {
  companyName: string;
  reportDate: string;
  generatedAtLabel: string;
  timezone: string;
  rows: DailyStockCategoryRow[];
  storeTotals: DailyStockStoreTotal[];
  grandTotal: {
    reachedBuffer: number;
    reachedMinimum: number;
    belowMinimum: number;
    zeroStock: number;
    totalAffected: number;
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function badge(count: number, bg: string, fg: string): string {
  if (count <= 0) {
    return `<span style="color:#94a3b8;">0</span>`;
  }
  return `<span style="display:inline-block;min-width:28px;padding:2px 8px;border-radius:999px;background:${bg};color:${fg};font-weight:700;font-size:12px;">${count}</span>`;
}

export function buildDailyStockAlertEmail(report: DailyStockReportData): {
  subject: string;
  text: string;
  html: string;
} {
  const subject = `Daily Store-Wise Material Stock Alert | ${report.companyName} | ${report.reportDate}`;

  const textLines: string[] = [
    `Daily Store-Wise Material Stock Alert — ${report.companyName}`,
    `Generated: ${report.generatedAtLabel}`,
    '',
    'Location | Category | Branch | Reached Buffer | Minimum Stock | Below Minimum Stock | Zero Stock | Total',
    ...report.rows.map(
      (r) =>
        `${r.location} | ${r.category} | ${r.branch} | ${r.reachedBuffer} | ${r.reachedMinimum} | ${r.belowMinimum} | ${r.zeroStock} | ${r.totalAffected}`,
    ),
    '',
    `Grand Total: Reached Buffer=${report.grandTotal.reachedBuffer}, Minimum Stock=${report.grandTotal.reachedMinimum}, Below Minimum=${report.grandTotal.belowMinimum}, Zero Stock=${report.grandTotal.zeroStock}, Total Affected=${report.grandTotal.totalAffected}`,
  ];

  // Group rows by store so we can render a per-store total row right after each store's categories.
  const rowsByStore = new Map<string, DailyStockCategoryRow[]>();
  for (const row of report.rows) {
    const key = `${row.location}||${row.branch}`;
    const list = rowsByStore.get(key) ?? [];
    list.push(row);
    rowsByStore.set(key, list);
  }

  let bodyRowsHtml = '';
  if (report.rows.length === 0) {
    bodyRowsHtml = `
      <tr>
        <td colspan="8" style="padding:24px 16px;text-align:center;color:#64748b;font-size:14px;">
          All monitored materials across all stores are currently above their alert thresholds.
        </td>
      </tr>
    `;
  } else {
    for (const store of report.storeTotals) {
      const key = `${store.location}||${store.branch}`;
      const storeRows = rowsByStore.get(key) ?? [];
      for (const r of storeRows) {
        bodyRowsHtml += `
          <tr>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#0f172a;">${escapeHtml(r.location)}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;color:#334155;">${escapeHtml(r.category)}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;color:#475569;">${escapeHtml(r.branch)}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;">${badge(r.reachedBuffer, '#eff6ff', '#1d4ed8')}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;">${badge(r.reachedMinimum, '#fefce8', '#a16207')}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;">${badge(r.belowMinimum, '#fff7ed', '#c2410c')}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;">${badge(r.zeroStock, '#fef2f2', '#b91c1c')}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;font-weight:700;color:#0f172a;">${r.totalAffected}</td>
          </tr>
        `;
      }
      bodyRowsHtml += `
        <tr style="background:#f8fafc;">
          <td colspan="3" style="padding:8px 12px;border-bottom:2px solid #cbd5e1;font-weight:700;color:#1e293b;font-size:12px;">
            Store Total — ${escapeHtml(store.location)}
          </td>
          <td style="padding:8px 12px;border-bottom:2px solid #cbd5e1;text-align:center;font-weight:700;color:#1d4ed8;font-size:12px;">${store.reachedBuffer}</td>
          <td style="padding:8px 12px;border-bottom:2px solid #cbd5e1;text-align:center;font-weight:700;color:#a16207;font-size:12px;">${store.reachedMinimum}</td>
          <td style="padding:8px 12px;border-bottom:2px solid #cbd5e1;text-align:center;font-weight:700;color:#c2410c;font-size:12px;">${store.belowMinimum}</td>
          <td style="padding:8px 12px;border-bottom:2px solid #cbd5e1;text-align:center;font-weight:700;color:#b91c1c;font-size:12px;">${store.zeroStock}</td>
          <td style="padding:8px 12px;border-bottom:2px solid #cbd5e1;text-align:center;font-weight:700;color:#0f172a;font-size:12px;">${store.totalAffected}</td>
        </tr>
      `;
    }
  }

  const g = report.grandTotal;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:900px;margin:0 auto;padding:24px 16px;">
    <div style="background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 16px rgba(15,23,42,0.06);">
      <div style="background:#0f172a;color:#ffffff;padding:20px 24px;">
        <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#94a3b8;margin-bottom:4px;">
          Daily Store-Wise Material Stock Alert
        </div>
        <div style="font-size:20px;font-weight:700;margin-bottom:6px;">
          ${escapeHtml(report.companyName)}
        </div>
        <div style="font-size:13px;color:#cbd5e1;">
          Report generated on ${escapeHtml(report.generatedAtLabel)}
        </div>
      </div>

      <div style="padding:20px 24px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:20px;border-collapse:separate;border-spacing:8px 0;">
          <tr>
            <td style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:12px;text-align:center;">
              <div style="font-size:11px;color:#1e40af;font-weight:600;text-transform:uppercase;">Reached Buffer</div>
              <div style="font-size:22px;font-weight:700;color:#1d4ed8;margin-top:4px;">${g.reachedBuffer}</div>
            </td>
            <td style="background:#fefce8;border:1px solid #fde68a;border-radius:8px;padding:12px;text-align:center;">
              <div style="font-size:11px;color:#854d0e;font-weight:600;text-transform:uppercase;">Minimum Stock</div>
              <div style="font-size:22px;font-weight:700;color:#a16207;margin-top:4px;">${g.reachedMinimum}</div>
            </td>
            <td style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:12px;text-align:center;">
              <div style="font-size:11px;color:#9a3412;font-weight:600;text-transform:uppercase;">Below Minimum</div>
              <div style="font-size:22px;font-weight:700;color:#c2410c;margin-top:4px;">${g.belowMinimum}</div>
            </td>
            <td style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:12px;text-align:center;">
              <div style="font-size:11px;color:#991b1b;font-weight:600;text-transform:uppercase;">Zero Stock</div>
              <div style="font-size:22px;font-weight:700;color:#b91c1c;margin-top:4px;">${g.zeroStock}</div>
            </td>
          </tr>
        </table>

        <div style="overflow-x:auto;">
          <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:13px;min-width:680px;">
            <thead>
              <tr style="background:#f8fafc;">
                <th align="left" style="padding:10px 12px;border-bottom:2px solid #cbd5e1;color:#334155;font-weight:700;white-space:nowrap;">Location</th>
                <th align="left" style="padding:10px 12px;border-bottom:2px solid #cbd5e1;color:#334155;font-weight:700;white-space:nowrap;">Category</th>
                <th align="left" style="padding:10px 12px;border-bottom:2px solid #cbd5e1;color:#334155;font-weight:700;white-space:nowrap;">Branch</th>
                <th align="center" style="padding:10px 12px;border-bottom:2px solid #cbd5e1;color:#1d4ed8;font-weight:700;white-space:nowrap;">Reached Buffer</th>
                <th align="center" style="padding:10px 12px;border-bottom:2px solid #cbd5e1;color:#a16207;font-weight:700;white-space:nowrap;">Minimum Stock</th>
                <th align="center" style="padding:10px 12px;border-bottom:2px solid #cbd5e1;color:#c2410c;font-weight:700;white-space:nowrap;">Below Minimum Stock</th>
                <th align="center" style="padding:10px 12px;border-bottom:2px solid #cbd5e1;color:#b91c1c;font-weight:700;white-space:nowrap;">Zero Stock</th>
                <th align="center" style="padding:10px 12px;border-bottom:2px solid #cbd5e1;color:#0f172a;font-weight:700;white-space:nowrap;">Total</th>
              </tr>
            </thead>
            <tbody>
              ${bodyRowsHtml}
            </tbody>
            <tfoot>
              <tr style="background:#0f172a;color:#ffffff;">
                <td colspan="3" style="padding:12px;font-weight:700;">Grand Total (All Stores)</td>
                <td style="padding:12px;text-align:center;font-weight:700;">${g.reachedBuffer}</td>
                <td style="padding:12px;text-align:center;font-weight:700;">${g.reachedMinimum}</td>
                <td style="padding:12px;text-align:center;font-weight:700;">${g.belowMinimum}</td>
                <td style="padding:12px;text-align:center;font-weight:700;">${g.zeroStock}</td>
                <td style="padding:12px;text-align:center;font-weight:700;">${g.totalAffected}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        <p style="margin:18px 0 0;font-size:12px;color:#64748b;line-height:1.5;">
          Each material in a store is counted once under its highest-priority condition: Zero Stock, Below Minimum Stock, Minimum Stock, or Reached Buffer.
          You can adjust your personal daily trigger time from the Current Stock page.
        </p>
      </div>
    </div>
  </div>
</body>
</html>`;

  return { subject, text: textLines.join('\n'), html };
}
