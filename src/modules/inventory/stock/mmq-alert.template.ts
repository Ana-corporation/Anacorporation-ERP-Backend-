export type LowStockAlertContent = {
  partNumber: string;
  partName: string;
  siteName: string;
  storeName: string;
  binName: string;
  currentQuantity: string;
  minimumQuantity: string;
  alertThreshold: string;
  bufferPercent: number;
  bufferAmount: string;
  rawSum: string;
  uom: string;
};

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function oneLine(value: string, max = 180): string {
  const clean = value.replace(/[\r\n\t]+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max) : clean;
}

export function mmqAlertSubject(partNumber: string, partName: string, siteName: string): string {
  return `⚠️ Low Stock Alert | ${oneLine(partNumber)} | ${oneLine(partName)} | ${oneLine(siteName)}`;
}

export function buildLowStockAlertEmail(content: LowStockAlertContent): { subject: string; text: string; html: string } {
  const partNumber = esc(content.partNumber);
  const partName = esc(content.partName);
  const siteName = esc(content.siteName);
  const storeName = esc(content.storeName);
  const binName = esc(content.binName);
  const currentQuantity = esc(content.currentQuantity);
  const minimumQuantity = esc(content.minimumQuantity);
  const alertThreshold = esc(content.alertThreshold);
  const bufferPercent = esc(String(content.bufferPercent));
  const bufferAmount = esc(content.bufferAmount);
  const rawSum = esc(content.rawSum);
  const uom = esc(content.uom);
  const subject = mmqAlertSubject(content.partNumber, content.partName, content.siteName);
  const text = [
    'Low Stock Alert',
    '',
    `Part Number: ${content.partNumber}`,
    `Part Name: ${content.partName}`,
    `Site / Branch: ${content.siteName}`,
    `Store: ${content.storeName}`,
    `Store Bin: ${content.binName}`,
    `Current Quantity: ${content.currentQuantity} ${content.uom}`,
    `Minimum Quantity: ${content.minimumQuantity} ${content.uom}`,
    `Alert Threshold: ${content.alertThreshold} ${content.uom}`,
    `Alert Buffer: ${content.bufferPercent}%`,
    `Calculation: ${content.minimumQuantity} + ${content.bufferAmount} = ${content.rawSum}, rounded up to ${content.alertThreshold} ${content.uom}.`,
    '',
    'Please verify the available inventory and initiate replenishment.',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Low Stock Alert</title>
</head>
<body style="margin:0; padding:0; background-color:#f3f5f9; font-family:Arial,Helvetica,sans-serif; color:#263445;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f5f9; padding:30px 10px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%; max-width:600px; background:#ffffff; border-radius:10px; overflow:hidden;">
          <tr>
            <td style="background:#172b4d; padding:25px 30px;">
              <div style="font-size:21px; font-weight:bold; color:#ffffff;">📦 INVENTORY MANAGEMENT</div>
              <div style="font-size:11px; color:#cbd5e1; margin-top:6px; letter-spacing:1px;">STOCK MONITORING &amp; NOTIFICATION</div>
            </td>
          </tr>
          <tr>
            <td style="background:#fff4e5; padding:25px 30px; border-bottom:1px solid #fed7aa;">
              <div style="font-size:23px; font-weight:bold; color:#c2410c;">⚠️ Low Stock Alert!</div>
              <p style="font-size:14px; line-height:22px; color:#7c2d12; margin-bottom:0;">
                A material has reached its predefined stock alert threshold.
                Please review the inventory and arrange replenishment.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:30px;">
              <p style="font-size:14px; line-height:22px; margin-top:0;">Hello Team,</p>
              <p style="font-size:14px; line-height:23px; color:#526174;">
                The following material has reached its low-stock alert level.
                Please review the details below and take the necessary action.
              </p>
              <h3 style="font-size:15px; color:#172b4d; margin:25px 0 12px;">MATERIAL INFORMATION</h3>
              <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0; border-radius:7px;">
                <tr style="background:#f8fafc;">
                  <td style="padding:12px; font-size:13px; color:#64748b; width:40%;">Part Number</td>
                  <td style="padding:12px; font-size:13px; font-weight:bold;">${partNumber}</td>
                </tr>
                <tr>
                  <td style="padding:12px; font-size:13px; color:#64748b;">Part Name</td>
                  <td style="padding:12px; font-size:13px; font-weight:bold;">${partName}</td>
                </tr>
                <tr style="background:#f8fafc;">
                  <td style="padding:12px; font-size:13px; color:#64748b;">Site / Branch</td>
                  <td style="padding:12px; font-size:13px; font-weight:bold;">${siteName}</td>
                </tr>
                <tr>
                  <td style="padding:12px; font-size:13px; color:#64748b;">Store</td>
                  <td style="padding:12px; font-size:13px; font-weight:bold;">${storeName}</td>
                </tr>
                <tr style="background:#f8fafc;">
                  <td style="padding:12px; font-size:13px; color:#64748b;">Store Bin</td>
                  <td style="padding:12px; font-size:13px; font-weight:bold;">${binName}</td>
                </tr>
              </table>
              <h3 style="font-size:15px; color:#172b4d; margin:28px 0 12px;">STOCK LEVEL SUMMARY</h3>
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td width="33%" style="padding-right:6px;">
                    <table width="100%" style="background:#f1f5f9; border-radius:7px;">
                      <tr><td style="padding:15px 10px;">
                        <div style="font-size:11px; color:#64748b;">CURRENT STOCK</div>
                        <div style="font-size:27px; font-weight:bold; color:#172b4d; margin-top:7px;">${currentQuantity}</div>
                        <div style="font-size:11px; color:#64748b;">${uom}</div>
                      </td></tr>
                    </table>
                  </td>
                  <td width="33%" style="padding:0 3px;">
                    <table width="100%" style="background:#f1f5f9; border-radius:7px;">
                      <tr><td style="padding:15px 10px;">
                        <div style="font-size:11px; color:#64748b;">MINIMUM QTY</div>
                        <div style="font-size:27px; font-weight:bold; color:#172b4d; margin-top:7px;">${minimumQuantity}</div>
                        <div style="font-size:11px; color:#64748b;">${uom}</div>
                      </td></tr>
                    </table>
                  </td>
                  <td width="33%" style="padding-left:6px;">
                    <table width="100%" style="background:#fff4e5; border-radius:7px;">
                      <tr><td style="padding:15px 10px;">
                        <div style="font-size:11px; color:#c2410c;">ALERT LEVEL</div>
                        <div style="font-size:27px; font-weight:bold; color:#c2410c; margin-top:7px;">${alertThreshold}</div>
                        <div style="font-size:11px; color:#9a3412;">${uom}</div>
                      </td></tr>
                    </table>
                  </td>
                </tr>
              </table>
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px; border:1px solid #e2e8f0; border-radius:7px;">
                <tr>
                  <td style="padding:16px;">
                    <div style="font-size:14px; font-weight:bold; color:#172b4d;">Alert Configuration</div>
                    <div style="margin-top:10px; font-size:13px; color:#64748b;">Minimum Quantity + ${bufferPercent}% Buffer</div>
                    <div style="font-size:20px; font-weight:bold; color:#172b4d; margin-top:8px;">${minimumQuantity} + ${bufferAmount} = ${rawSum}</div>
                    <div style="font-size:12px; color:#64748b; margin-top:5px;">Rounded up to ${alertThreshold} ${uom}.</div>
                  </td>
                </tr>
              </table>
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px; background:#fff7ed; border-left:4px solid #ea580c;">
                <tr>
                  <td style="padding:17px;">
                    <div style="font-size:14px; font-weight:bold; color:#9a3412;">📋 Required Action</div>
                    <p style="font-size:13px; line-height:22px; color:#7c2d12; margin-bottom:0;">
                      Please verify the available inventory and initiate the
                      replenishment process to avoid stock shortages.
                    </p>
                  </td>
                </tr>
              </table>
              <p style="font-size:14px; margin-top:28px;">
                Regards,<br><br>
                <strong style="color:#172b4d;">Inventory Management System</strong>
              </p>
            </td>
          </tr>
          <tr>
            <td align="center" style="background:#172b4d; padding:20px;">
              <div style="font-size:12px; color:#ffffff; font-weight:bold;">AUTOMATED INVENTORY NOTIFICATION</div>
              <div style="font-size:11px; color:#cbd5e1; margin-top:7px;">Stock Monitoring &amp; Management System</div>
              <div style="font-size:10px; color:#94a3b8; margin-top:12px;">This is an automated email. Please do not reply.</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}
