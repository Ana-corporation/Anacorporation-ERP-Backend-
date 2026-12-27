/**
 * End-to-end API test of the customer sales workflow over HTTP.
 * Creates two throw-away companies on the DEV database and deletes them afterwards.
 * The backend must be running (default http://localhost:3002/api/v1).
 *
 *   node scripts/test-sales-api.js
 */
require('./apply-gcp-sql-env');
const { randomBytes, randomUUID } = require('crypto');
const bcrypt = require('bcrypt');
const { PrismaClient } = require('@prisma/client');

const BASE = process.env.API_BASE || 'http://localhost:3002/api/v1';
if (process.env.NODE_ENV === 'production' || !/schema=Erp_test_db/.test(process.env.DATABASE_URL || '')) {
  throw new Error('This test only runs against the DEV database (schema Erp_test_db).');
}

const prisma = new PrismaClient();
const stamp = Date.now().toString(36).toUpperCase();
const password = `${randomBytes(12).toString('hex')}aA1!`;
let passed = 0;
const failures = [];

function check(name, ok, info) {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${JSON.stringify(info)?.slice(0, 400)}`}`);
}

async function call(token, method, path, body, headers = {}) {
  const isForm = body instanceof FormData;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(isForm ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data ?? json, code: json.code ?? json.error?.code, body: json };
}

const isoDay = (offset = 0) => new Date(Date.now() + 5.5 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

async function makeCompany(tag, planId, crm) {
  const company = await prisma.company.create({ data: { companyCode: `SALESAPI_${tag}_${stamp}`, name: `Sales API test ${tag}`, status: 'active' } });
  const companyId = company.companyId;
  await prisma.companySubscription.create({
    data: { companyId, planId, startDate: new Date(), endDate: new Date(Date.now() + 86_400_000 * 30), status: 'active', amount: 0 },
  });
  await prisma.companyModule.create({ data: { companyId, moduleId: crm.moduleId, isActive: true, activatedDate: new Date() } });
  const uom = await prisma.uom.create({ data: { companyId, code: 'NOS', name: 'Numbers' } });
  const item = (code, description) => prisma.item.create({ data: { companyId, itemCode: `${code}-${stamp}`, description, inventoryUomId: uom.uomId } });
  const zeta = await item('ZETA700', 'Zeta 700');
  const conveyor = await item('CONV', 'Conveyor');
  const customer = await prisma.customer.create({ data: { companyId, customerCode: `C-${stamp}`, name: 'ABC Engineering Pvt. Ltd.' } });
  return { companyId, company, uom: uom.uomId.toString(), zeta: zeta.itemId.toString(), conveyor: conveyor.itemId.toString(), customer: customer.customerId.toString() };
}

async function makeUser(ctx, tag, roleCode, codes) {
  const user = await prisma.user.create({
    data: { username: `salesapi.${tag}.${stamp}`.toLowerCase(), email: `salesapi.${tag}.${stamp}@example.invalid`.toLowerCase(), firstName: 'Sales', lastName: tag, displayName: `Sales ${tag}`, isActive: true },
  });
  await prisma.userAuthentication.create({ data: { userId: user.userId, passwordHash: await bcrypt.hash(password, 10), isEmailVerified: true, failedLoginCount: 0 } });
  await prisma.userCompany.create({ data: { userId: user.userId, companyId: ctx.companyId, employeeId: tag, status: 'active', isDefault: true } });
  const role = await prisma.role.create({
    data: { companyId: ctx.companyId, roleCode, roleName: roleCode, ...(roleCode === 'ADMIN' ? { isSystem: true, roleType: 'SYSTEM', systemTemplateKey: 'ADMIN' } : {}) },
  });
  if (codes) {
    const permissions = await prisma.permission.findMany({ where: { permissionCode: { in: codes } } });
    if (permissions.length !== codes.length) throw new Error(`Only ${permissions.length} of ${codes.length} permissions exist`);
    await prisma.rolePermission.createMany({ data: permissions.map((p) => ({ roleId: role.roleId, moduleId: p.moduleId, permissionId: p.permissionId, isAllowed: true })) });
  }
  await prisma.userRole.create({ data: { userId: user.userId, companyId: ctx.companyId, roleId: role.roleId, isActive: true } });
  const login = await call(null, 'POST', '/auth/login', { employeeCode: tag, password, companyCode: ctx.company.companyCode });
  if (!login.data?.accessToken) throw new Error(`Login failed for ${tag}: ${JSON.stringify(login.body)}`);
  return { token: login.data.accessToken, userId: user.userId };
}

async function cleanUp(companyIds, userIds) {
  const where = { companyId: { in: companyIds } };
  await prisma.salesOrder.deleteMany({ where });
  await prisma.customerPurchaseOrder.deleteMany({ where });
  await prisma.salesQuotation.deleteMany({ where });
  await prisma.customerEnquiry.deleteMany({ where });
  await prisma.item.deleteMany({ where });
  await prisma.customer.deleteMany({ where });
  await prisma.userRole.deleteMany({ where });
  await prisma.userAudit.deleteMany({ where });
  await prisma.company.deleteMany({ where });
  await prisma.user.deleteMany({ where: { userId: { in: userIds } } });
}

async function run(a, b, currencyId) {
  // The server grants ADMIN packs once per process, so these new roles get their codes here.
  const adminCodes = (await prisma.permission.findMany({ where: { module: { moduleCode: 'crm' } }, select: { permissionCode: true } })).map((p) => p.permissionCode);
  const admin = await makeUser(a, 'ADM', 'ADMIN', adminCodes);
  a.userIds.push(admin.userId);
  const resources = ['customer_enquiries', 'sales_quotations', 'customer_purchase_orders', 'sales_orders'];
  const viewer = await makeUser(a, 'VIEW', 'VIEWER', resources.map((r) => `${r}:view`));
  const maker = await makeUser(a, 'MAKE', 'MAKER', resources.flatMap((r) => ['view', 'create', 'edit'].map((x) => `${r}:${x}`)));
  const other = await makeUser(b, 'OTH', 'ADMIN', adminCodes);
  a.userIds.push(viewer.userId, maker.userId, other.userId);
  const A = `/companies/${a.companyId}`;
  const api = (method, path, body, headers) => call(admin.token, method, `${A}${path}`, body, headers);

  console.log('\n--- Enquiries');
  const line = (over = {}) => ({ itemId: a.zeta, quantity: '1', uomId: a.uom, specification: 'Per attached specification', targetDeliveryDate: isoDay(60), ...over });
  const enquiry = (over = {}) => ({ enquiryDate: isoDay(), source: 'PHONE', priority: 'NORMAL', customerId: a.customer, contactName: 'R. Kumar', contactEmail: 'rkumar@example.invalid', customerNotes: 'Needs delivery within 60 days.', internalNotes: 'INTERNAL-ONLY', lines: [line()], ...over });
  let r = await api('POST', '/customer-enquiries', enquiry({ submit: true }));
  const enq = r.data;
  check('Create enquiry and submit -> UNDER_REVIEW with a generated number', r.status === 201 && enq.status === 'UNDER_REVIEW' && /^ENQ\/\d{4}.*\/\d{4}$/.test(enq.enquiryNo), r.body);
  check('Enquiry copies the item name and unit', enq.lines?.[0]?.productName === 'Zeta 700' && enq.lines[0].uomCode === 'NOS', enq.lines);
  r = await api('POST', '/customer-enquiries', { enquiryDate: isoDay(), source: 'EMAIL' });
  const draft = r.data;
  check('Save a draft without customer or lines -> NEW', r.status === 201 && draft.status === 'NEW' && draft.customerId === null, r.body);
  check('Enquiry numbers are different', draft.enquiryNo !== enq.enquiryNo);
  r = await api('POST', `/customer-enquiries/${draft.enquiryId}/submit`, { rowVersion: draft.rowVersion });
  check('Submit without a customer is refused', r.status === 400 && r.code === 'SALES_CUSTOMER_REQUIRED', r.body);
  r = await api('POST', '/customer-enquiries', enquiry({ lines: [], submit: true }));
  check('Submit without lines is refused', r.status === 400 && r.code === 'SALES_LINES_REQUIRED', r.body);
  for (const [name, over] of [
    ['quantity 0', { lines: [line({ quantity: '0' })] }],
    ['negative quantity', { lines: [line({ quantity: '-1' })] }],
    ['impossible date', { enquiryDate: '2026-02-31' }],
    ['target before enquiry date', { lines: [line({ targetDeliveryDate: isoDay(-1) })] }],
    ['unknown source', { source: 'FAX' }],
    ['bad email', { contactEmail: 'nope' }],
    ['line without item or product', { lines: [{ quantity: '1' }] }],
    ["another company's customer", { customerId: b.customer }],
    ["another company's item", { lines: [line({ itemId: b.zeta })] }],
    ["another company's unit", { lines: [line({ uomId: b.uom })] }],
    ["another company's salesperson", { salespersonUserId: other.userId.toString() }],
  ]) {
    r = await api('POST', '/customer-enquiries', enquiry(over));
    check(`Enquiry with ${name} is refused`, r.status === 400 || r.status === 422, { status: r.status, body: r.body });
  }
  r = await api('PUT', `/customer-enquiries/${draft.enquiryId}`, enquiry({ rowVersion: draft.rowVersion, lines: [line(), { productName: 'Custom feeder', quantity: '2.5' }] }));
  check('Edit draft: add customer, item line and free-text line', r.status === 200 && r.data.lines.length === 2 && r.data.lines[1].itemId === null, r.body);
  const edited = r.data;
  r = await api('PUT', `/customer-enquiries/${draft.enquiryId}`, enquiry({ rowVersion: draft.rowVersion }));
  check('Edit with an old version is refused', r.status === 409, r.body);
  r = await api('POST', `/customer-enquiries/${draft.enquiryId}/cancel`, { rowVersion: edited.rowVersion, reason: '' });
  check('Cancel without a reason is refused', r.status === 400 || r.status === 422, r.body);
  r = await api('POST', `/customer-enquiries/${draft.enquiryId}/cancel`, { rowVersion: edited.rowVersion, reason: 'Entered twice' });
  check('Cancel enquiry', r.status === 200 && r.data.status === 'CANCELLED', r.body);
  r = await api('PUT', `/customer-enquiries/${draft.enquiryId}`, enquiry({ rowVersion: r.data.rowVersion }));
  check('Cancelled enquiry cannot be edited', r.status === 400 && r.code === 'ENQUIRY_LOCKED', r.body);
  r = await api('POST', '/customer-enquiries', enquiry({ submit: true }));
  r = await api('POST', `/customer-enquiries/${r.data.enquiryId}/close-lost`, { rowVersion: r.data.rowVersion, reason: 'Bought elsewhere' });
  check('Close enquiry as lost', r.status === 200 && r.data.status === 'CLOSED_LOST' && r.data.closeReason === 'Bought elsewhere', r.body);
  const lost = r.data;
  const key = randomUUID();
  const [k1, k2] = [await api('POST', '/customer-enquiries', enquiry(), { 'Idempotency-Key': key }), await api('POST', '/customer-enquiries', enquiry(), { 'Idempotency-Key': key })];
  check('Same Idempotency-Key creates one enquiry', k1.data.enquiryId && k1.data.enquiryId === k2.data.enquiryId, [k1.body, k2.body]);
  r = await api('GET', '/customer-enquiries?status=UNDER_REVIEW&source=PHONE&search=zeta&limit=50');
  check('List enquiries with status, source and search', r.status === 200 && r.data.items.length === 1 && r.data.items[0].enquiryNo === enq.enquiryNo, r.body);
  r = await api('GET', `/customer-enquiries?dateFrom=${isoDay(1)}`);
  check('Date filter excludes older enquiries', r.status === 200 && r.data.total === 0, r.body);
  r = await api('GET', '/customer-enquiries/next-number');
  check('Next enquiry number preview', r.status === 200 && /^ENQ/.test(r.data.number), r.body);

  console.log('\n--- Quotations');
  const qLine = (over = {}) => ({ itemId: a.zeta, quantity: '1', uomId: a.uom, unitPrice: '1200000', discountType: 'PERCENT', discountValue: '0', taxPct: '18', specification: 'Per attached specification', ...over });
  const terms = { deliveryPeriod: '60 days from advance', deliveryLocation: 'Customer site', paymentTerms: '30% advance, 70% before dispatch', warranty: '12 months', installation: 'Included', freightTerms: 'Extra at actuals', internalNotes: 'INTERNAL-ONLY' };
  const quote = (over = {}) => ({ quotationDate: isoDay(), validUntil: isoDay(20), currencyId, ...terms, lines: [qLine()], ...over });
  r = await api('POST', '/sales-quotations/calculate', { freightAmount: '100', otherCharges: '50.50', lines: [qLine({ quantity: '3', unitPrice: '99.99', discountValue: '10' }), qLine({ quantity: '2', unitPrice: '500', discountType: 'AMOUNT', discountValue: '100' })] });
  // 299.97 - 30.00 = 269.97, tax 48.59; 1000 - 100 = 900, tax 162
  check('Totals: percent and amount discount, tax, freight, rounding', Number(r.data.totals?.taxableTotal) === 1169.97 && Number(r.data.totals.taxTotal) === 210.59 && Number(r.data.totals.grandTotal) === 1531.06, r.body);
  r = await api('POST', '/sales-quotations', quote({ enquiryId: enq.enquiryId, totals: { grandTotal: 1 } }));
  let q = r.data;
  const rev0 = () => q.revisions.find((x) => x.revisionNo === 0);
  check('Create quotation from enquiry (Rev 0 draft, customer and contact copied)', r.status === 201 && q.status === 'DRAFT' && q.draftRevisionNo === 0 && q.customerId === a.customer && q.contactName === 'R. Kumar' && q.enquiryId === enq.enquiryId, r.body);
  check('Server totals: 12,00,000 + 18% = 14,16,000', Number(rev0().taxableTotal) === 1200000 && Number(rev0().taxTotal) === 216000 && Number(rev0().grandTotal) === 1416000, rev0());
  r = await api('GET', `/customer-enquiries/${enq.enquiryId}`);
  check('A draft quotation does not change the enquiry status', r.data.status === 'UNDER_REVIEW', r.data.status);
  for (const [name, over] of [
    ['no lines', { lines: [] }],
    ['quantity 0', { lines: [qLine({ quantity: '0' })] }],
    ['negative price', { lines: [qLine({ unitPrice: '-5' })] }],
    ['discount above 100%', { lines: [qLine({ discountValue: '101' })] }],
    ['discount above the line value', { lines: [qLine({ discountType: 'AMOUNT', discountValue: '1200001' })] }],
    ['tax above 100%', { lines: [qLine({ taxPct: '101' })] }],
    ['validity before its date', { validUntil: isoDay(-1) }],
    ['no customer', { customerId: undefined }],
    ['unknown currency', { currencyId: '99999999' }],
    ["another company's item", { lines: [qLine({ itemId: b.zeta })] }],
  ]) {
    r = await api('POST', '/sales-quotations', quote({ customerId: a.customer, ...over }));
    check(`Quotation with ${name} is refused`, r.status === 400 || r.status === 422, { status: r.status, body: r.body });
  }
  r = await api('POST', '/sales-quotations', quote({ enquiryId: lost.enquiryId }));
  check('Quotation from a lost enquiry is refused', r.status === 400 && r.code === 'ENQUIRY_NOT_QUOTABLE', r.body);
  r = await api('PUT', `/sales-quotations/${q.quotationId}`, quote({ rowVersion: q.rowVersion, otherTerms: 'Subject to site inspection' }));
  check('Edit draft quotation', r.status === 200 && r.data.revisions[0].otherTerms === 'Subject to site inspection', r.body);
  q = r.data;
  r = await call(maker.token, 'POST', `${A}/sales-quotations/${q.quotationId}/send`, { rowVersion: q.rowVersion });
  check('User without approve cannot mark as sent', r.status === 403, r.body);
  r = await api('POST', `/sales-quotations/${q.quotationId}/send`, { rowVersion: q.rowVersion });
  q = r.data;
  check('Mark Rev 0 as sent', r.status === 200 && q.status === 'SENT' && rev0().status === 'SENT' && rev0().sentAt, r.body);
  r = await api('GET', `/customer-enquiries/${enq.enquiryId}`);
  check('Enquiry becomes QUOTED when the quotation is sent', r.data.status === 'QUOTED', r.data.status);
  r = await api('PUT', `/sales-quotations/${q.quotationId}`, quote({ rowVersion: q.rowVersion }));
  check('Sent revision is read-only', r.status === 400 && r.code === 'QUOTATION_REVISION_READ_ONLY', r.body);
  const frozen = JSON.stringify({ ...rev0(), status: null });
  const revised = (over = {}) => quote({ rowVersion: q.rowVersion, revisionReason: 'PRICE', revisionNote: 'Customer asked for a price reduction', paymentTerms: '40% advance, 60% before dispatch', lines: [qLine({ unitPrice: '1150000' })], ...over });
  r = await api('POST', `/sales-quotations/${q.quotationId}/revisions`, revised({ revisionReason: undefined }));
  check('Revision without a reason is refused', r.status === 400 || r.status === 422, r.body);
  r = await api('POST', `/sales-quotations/${q.quotationId}/revisions`, revised());
  check('Create Rev 1 draft; Rev 0 stays the current offer', r.status === 201 && r.data.draftRevisionNo === 1 && r.data.currentRevisionNo === 0 && r.data.status === 'SENT', r.body);
  q = r.data;
  r = await api('POST', `/sales-quotations/${q.quotationId}/revisions`, revised({ rowVersion: q.rowVersion }));
  check('Second draft revision is refused', r.status === 400 && r.code === 'QUOTATION_DRAFT_EXISTS', r.body);
  r = await api('GET', `/sales-quotations/${q.quotationId}/compare?from=0&to=1`);
  const diff = (r.data.rows || []).filter((x) => !x.same).map((x) => x.field);
  check('Compare Rev 0 and Rev 1 shows price and payment terms', r.status === 200 && diff.includes('unitPrice') && diff.includes('paymentTerms') && !diff.includes('quantity') && !diff.includes('deliveryPeriod'), diff);
  r = await api('POST', `/sales-quotations/${q.quotationId}/send`, { rowVersion: q.rowVersion });
  q = r.data;
  check('Send Rev 1: Rev 0 superseded', r.status === 200 && q.currentRevisionNo === 1 && rev0().status === 'SUPERSEDED' && q.revisions[1].status === 'SENT', r.body);
  check('Rev 0 content is unchanged', JSON.stringify({ ...rev0(), status: null }) === frozen);
  r = await api('POST', '/sales-quotations', quote({ customerId: a.customer }));
  check('Create quotation directly for a customer', r.status === 201 && r.data.enquiryId === null, r.body);
  let direct = (await api('POST', `/sales-quotations/${r.data.quotationId}/send`, { rowVersion: r.data.rowVersion })).data;
  r = await api('POST', `/sales-quotations/${direct.quotationId}/reject`, { rowVersion: direct.rowVersion, reason: 'Too expensive' });
  check('Mark quotation as rejected', r.status === 200 && r.data.status === 'REJECTED', r.body);
  r = await api('POST', '/sales-quotations', quote({ customerId: a.customer, lines: [qLine({ quantity: '4' }), qLine({ itemId: a.conveyor, quantity: '2', unitPrice: '50000' })] }));
  direct = (await api('POST', `/sales-quotations/${r.data.quotationId}/send`, { rowVersion: r.data.rowVersion })).data;
  r = await api('POST', `/sales-quotations/${direct.quotationId}/accept`, { rowVersion: direct.rowVersion, note: 'Confirmed by phone' });
  direct = r.data;
  check('Mark quotation as accepted', r.status === 200 && direct.status === 'ACCEPTED', r.body);
  r = await api('POST', '/sales-quotations', quote({ customerId: a.customer, quotationDate: isoDay(-10), validUntil: isoDay(-1) }));
  r = await api('POST', `/sales-quotations/${r.data.quotationId}/send`, { rowVersion: r.data.rowVersion });
  check('Expired quotation cannot be sent', r.status === 400 && r.code === 'QUOTATION_EXPIRED', r.body);
  r = await api('GET', `/sales-quotations?status=SENT&customerId=${a.customer}&search=${encodeURIComponent(q.quotationNo)}`);
  check('List quotations with filters', r.status === 200 && r.data.items.length === 1 && r.data.items[0].revisionNo === 1 && Number(r.data.items[0].taxableTotal) === 1150000, r.body);
  r = await api('GET', '/sales-quotations/next-number');
  check('Next quotation number preview', r.status === 200 && /^QT/.test(r.data.number), r.body);

  console.log('\n--- Customer purchase orders');
  const poFrom = (quotation, over = {}, lineOver = {}) => {
    const revision = quotation.revisions.find((x) => x.revisionNo === quotation.currentRevisionNo);
    return {
      customerPoNo: 'ABC-PO-105', poDate: isoDay(), receivedDate: isoDay(), revisionId: revision.revisionId,
      deliveryTerms: revision.deliveryPeriod, deliveryLocation: revision.deliveryLocation, paymentTerms: revision.paymentTerms,
      freightAmount: revision.freightAmount, otherCharges: revision.otherCharges,
      lines: revision.lines.map((x) => ({ revisionLineId: x.revisionLineId, itemId: x.itemId, quantity: x.quantity, uomId: x.uomId, unitPrice: x.unitPrice, discountType: x.discountType, discountValue: x.discountValue, taxPct: x.taxPct, specification: x.specification, ...lineOver })),
      ...over,
    };
  };
  r = await api('GET', '/customer-purchase-orders/eligible-revisions');
  check('Eligible revisions list only current issued offers', r.status === 200 && r.data.some((x) => x.quotationNo === q.quotationNo && x.revisionNo === 1) && r.data.every((x) => !(x.quotationNo === q.quotationNo && x.revisionNo === 0)), r.body);
  r = await api('POST', '/customer-purchase-orders', poFrom(q, {}, { unitPrice: '1100000' }));
  let po = r.data;
  check('Register customer PO -> PENDING', r.status === 201 && po.status === 'PENDING' && Number(po.taxableTotal) === 1100000, r.body);
  check('Price difference is reported', po.hasDifferences && po.comparison.filter((x) => !x.same).map((x) => x.field).join() === 'unitPrice', po.comparison);
  for (const [name, over, expected] of [
    ['the same PO number (any case)', { customerPoNo: 'abc-po-105' }, 409],
    ['no PO number', { customerPoNo: ' ' }, 400],
    ['a future received date', { customerPoNo: 'X1', receivedDate: isoDay(2) }, 400],
    ['received before PO date', { customerPoNo: 'X2', receivedDate: isoDay(-2) }, 400],
    ['a superseded revision', { customerPoNo: 'X3', revisionId: rev0().revisionId }, 400],
    ['a line from another revision', { customerPoNo: 'X4', lines: [{ ...poFrom(q).lines[0], revisionLineId: rev0().lines[0].revisionLineId }] }, 400],
    ['no lines', { customerPoNo: 'X5', lines: [] }, 400],
  ]) {
    r = await api('POST', '/customer-purchase-orders', poFrom(q, over));
    check(`PO with ${name} is refused`, r.status === expected || (expected === 400 && r.status === 422), { status: r.status, body: r.body });
  }
  r = await api('POST', `/customer-purchase-orders/${po.customerPoId}/verify`, { rowVersion: po.rowVersion });
  check('Acceptance is blocked while the PO differs', r.status === 409 && r.code === 'CUSTOMER_PO_DIFFERENCES', r.body);
  r = await api('POST', `/customer-purchase-orders/${po.customerPoId}/verify`, { rowVersion: po.rowVersion, approveDifferences: true });
  check('Approving differences needs a note', r.status === 400 && r.code === 'CUSTOMER_PO_NOTE_REQUIRED', r.body);
  r = await api('POST', '/sales-orders', { customerPoId: po.customerPoId, orderDate: isoDay() });
  check('Sales order from an unverified PO is refused', r.status === 400 && r.code === 'CUSTOMER_PO_NOT_VERIFIED', r.body);
  r = await api('POST', `/customer-purchase-orders/${po.customerPoId}/clarify`, { rowVersion: po.rowVersion, reason: 'Price does not match Rev 1' });
  po = r.data;
  check('Return PO for clarification', r.status === 200 && po.status === 'CLARIFICATION' && po.verificationNotes === 'Price does not match Rev 1', r.body);
  r = await api('PUT', `/customer-purchase-orders/${po.customerPoId}`, poFrom(q, { rowVersion: po.rowVersion }));
  po = r.data;
  check('Corrected PO goes back to PENDING and matches', r.status === 200 && po.status === 'PENDING' && !po.hasDifferences, r.body);
  r = await call(maker.token, 'POST', `${A}/customer-purchase-orders/${po.customerPoId}/verify`, { rowVersion: po.rowVersion });
  check('User without approve cannot verify a PO', r.status === 403, r.body);
  r = await api('POST', `/customer-purchase-orders/${po.customerPoId}/verify`, { rowVersion: po.rowVersion, note: 'All lines match Rev 1' });
  po = r.data;
  check('Accept PO -> VERIFIED with who and when', r.status === 200 && po.status === 'VERIFIED' && po.verifiedByName && po.verifiedAt && !po.differencesApproved, r.body);
  q = (await api('GET', `/sales-quotations/${q.quotationId}`)).data;
  check('Verified PO marks Rev 1 as ACCEPTED', q.status === 'ACCEPTED' && q.revisions[1].status === 'ACCEPTED', q.status);
  r = await api('PUT', `/customer-purchase-orders/${po.customerPoId}`, poFrom(q, { rowVersion: po.rowVersion }));
  check('Verified PO is read-only', r.status === 400 && r.code === 'CUSTOMER_PO_LOCKED', r.body);
  r = await api('POST', `/sales-quotations/${q.quotationId}/revisions`, revised({ rowVersion: q.rowVersion }));
  check('Ordered quotation cannot be revised', r.status === 400 && r.code === 'QUOTATION_ALREADY_ORDERED', r.body);
  r = await api('POST', '/customer-purchase-orders', poFrom(direct, { customerPoNo: 'ABC-PO-200' }));
  r = await api('POST', `/customer-purchase-orders/${r.data.customerPoId}/reject`, { rowVersion: r.data.rowVersion, reason: 'Wrong company name' });
  check('Reject customer PO', r.status === 200 && r.data.status === 'REJECTED', r.body);
  const partial = poFrom(direct, { customerPoNo: 'ABC-PO-200' });
  partial.lines = [{ ...partial.lines[0], quantity: '3', deliveryDate: isoDay(30) }];
  r = await api('POST', '/customer-purchase-orders', partial);
  let po2 = r.data;
  const missing = po2.comparison?.filter((x) => !x.same).map((x) => x.field) ?? [];
  check('Rejected PO number can be used again; partial PO shows quantity and missing line', r.status === 201 && missing.includes('quantity') && missing.includes('item'), r.body);
  r = await api('POST', `/customer-purchase-orders/${po2.customerPoId}/verify`, { rowVersion: po2.rowVersion, approveDifferences: true, note: 'Customer will order the rest later' });
  po2 = r.data;
  check('Approver accepts a PO with differences', r.status === 200 && po2.status === 'VERIFIED' && po2.differencesApproved === true, r.body);
  r = await api('GET', '/customer-purchase-orders?withoutOrder=true');
  check('List verified POs without an order', r.status === 200 && r.data.total === 2, r.body);

  console.log('\n--- Sales orders');
  r = await call(maker.token, 'POST', `${A}/sales-orders`, { customerPoId: po.customerPoId, orderDate: isoDay(), confirm: true });
  check('User without approve cannot create a confirmed order', r.status === 403, r.body);
  r = await api('POST', '/sales-orders', { customerPoId: po.customerPoId, orderDate: isoDay(), requestedDeliveryDate: isoDay(-1) });
  check('Delivery before the order date is refused', r.status === 400, r.body);
  r = await api('POST', '/sales-orders', { customerPoId: po.customerPoId, orderDate: isoDay(), lines: [{ customerPoLineId: po2.lines[0].customerPoLineId }] });
  check("Another PO's line is refused", r.status === 400 && r.code === 'CUSTOMER_PO_LINE_INVALID', r.body);
  const both = await Promise.all([0, 1].map(() => api('POST', '/sales-orders', { customerPoId: po.customerPoId, orderDate: isoDay(), requestedDeliveryDate: isoDay(60), confirm: true })));
  const made = both.find((x) => x.status === 201);
  check('Two simultaneous conversions create one order', both.filter((x) => x.status === 201).length === 1 && both.some((x) => x.status === 409 && x.code === 'SALES_ORDER_EXISTS'), both.map((x) => [x.status, x.code]));
  let so = made.data;
  check('Sales order number fits the machine format (SO + 5 digits)', /^SO\d{5}$/.test(so.salesOrderNo), so.salesOrderNo);
  check('Order links enquiry, quotation Rev 1 and customer PO', so.enquiry?.enquiryNo === enq.enquiryNo && so.quotation?.quotationNo === q.quotationNo && so.revisionNo === 1 && so.customerPo?.customerPoNo === 'ABC-PO-105', so);
  check('Order keeps the accepted values', so.status === 'CONFIRMED' && Number(so.taxableTotal) === 1150000 && Number(so.grandTotal) === 1357000 && so.paymentTerms === '40% advance, 60% before dispatch' && so.warranty === '12 months', so);
  check('Quantities start at 0 and invoiced is empty', Number(so.lines[0].orderedQty) === 1 && Number(so.lines[0].plannedQty) === 0 && Number(so.lines[0].deliveredQty) === 0 && so.lines[0].invoicedQty === null, so.lines);
  r = await api('POST', '/sales-orders', { customerPoId: po.customerPoId, orderDate: isoDay() });
  check('Duplicate conversion is refused', r.status === 409 && r.code === 'SALES_ORDER_EXISTS', r.body);
  r = await api('GET', `/customer-enquiries/${enq.enquiryId}`);
  check('Enquiry becomes CONVERTED', r.data.status === 'CONVERTED', r.data.status);
  const [stock, ledger] = await Promise.all([
    prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM item_warehouse_stock s JOIN items i ON i.item_id = s.item_id WHERE i.company_id = ${a.companyId}`),
    prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM stock_ledger_entries WHERE company_id = ${a.companyId}`).catch(() => [{ n: 0 }]),
  ]);
  check('No stock was created or moved', stock[0].n === 0 && ledger[0].n === 0, [stock, ledger]);
  r = await call(maker.token, 'POST', `${A}/sales-orders`, { customerPoId: po2.customerPoId, orderDate: isoDay(), requestedDeliveryDate: isoDay(45) });
  let so2 = r.data;
  check('Create draft order from a partial PO', r.status === 201 && so2.status === 'DRAFT' && Number(so2.lines[0].orderedQty) === 3, r.body);
  r = await api('PUT', `/sales-orders/${so2.salesOrderId}`, { rowVersion: so2.rowVersion, orderDate: isoDay(), notes: 'Ship in two lots', lines: [{ customerPoLineId: so2.lines[0].customerPoLineId, deliveryDate: isoDay(50), deliveryLocation: 'Plant 2' }] });
  check('Edit draft order delivery', r.status === 200 && r.data.lines[0].deliveryLocation === 'Plant 2' && r.data.lines[0].deliveryDate === isoDay(50), r.body);
  so2 = r.data;
  r = await call(maker.token, 'POST', `${A}/sales-orders/${so2.salesOrderId}/submit`, { rowVersion: so2.rowVersion });
  so2 = r.data;
  check('Send order for approval', r.status === 200 && so2.status === 'PENDING_APPROVAL', r.body);
  r = await call(maker.token, 'POST', `${A}/sales-orders/${so2.salesOrderId}/confirm`, { rowVersion: so2.rowVersion });
  check('User without approve cannot confirm', r.status === 403, r.body);
  so2 = (await api('POST', `/sales-orders/${so2.salesOrderId}/return`, { rowVersion: so2.rowVersion, reason: 'Check delivery date' })).data;
  check('Approver returns the order to draft', so2.status === 'DRAFT', so2);
  so2 = (await call(maker.token, 'POST', `${A}/sales-orders/${so2.salesOrderId}/submit`, { rowVersion: so2.rowVersion })).data;
  r = await api('POST', `/sales-orders/${so2.salesOrderId}/confirm`, { rowVersion: so2.rowVersion });
  so2 = r.data;
  check('Approver confirms the order', r.status === 200 && so2.status === 'CONFIRMED' && so2.approvedByName, r.body);
  r = await api('PUT', `/sales-orders/${so2.salesOrderId}`, { rowVersion: so2.rowVersion, orderDate: isoDay() });
  check('Confirmed order is read-only', r.status === 400 && r.code === 'SALES_ORDER_STATUS_INVALID', r.body);
  await prisma.salesOrderLine.updateMany({ where: { salesOrderId: BigInt(so2.salesOrderId) }, data: { deliveredQty: 1 } });
  r = await api('GET', '/sales-orders?search=ABC-PO-200');
  check('Partial delivery: delivered 1, balance 2', Number(r.data.items?.[0]?.deliveredQty) === 1 && Number(r.data.items[0].balanceQty) === 2, r.body);
  r = await api('POST', `/sales-orders/${so2.salesOrderId}/cancel`, { rowVersion: so2.rowVersion, reason: 'Customer request' });
  check('Order with deliveries cannot be cancelled', r.status === 409 && r.code === 'SALES_ORDER_STARTED', r.body);
  r = await api('POST', `/sales-orders/${so.salesOrderId}/cancel`, { rowVersion: so.rowVersion, reason: 'Customer postponed' });
  check('Cancel order keeps the reason', r.status === 200 && r.data.status === 'CANCELLED' && r.data.cancelReason === 'Customer postponed', r.body);
  r = await api('GET', `/customer-enquiries/${enq.enquiryId}`);
  check('Cancelling the only order returns the enquiry to QUOTED', r.data.status === 'QUOTED', r.data.status);
  r = await api('POST', '/sales-orders', { customerPoId: po.customerPoId, orderDate: isoDay(), confirm: true });
  check('PO can be converted again after cancellation', r.status === 201 && r.data.salesOrderNo !== so.salesOrderNo, r.body);
  r = await api('GET', '/sales-orders/next-number');
  check('Next sales order number preview', r.status === 200 && /^SO\d{5}$/.test(r.data.number), r.body);

  console.log('\n--- Dashboard, history, attachments');
  r = await api('GET', '/sales-dashboard');
  check('Dashboard counts', r.status === 200 && r.data.salesOrders.CONFIRMED === 2 && r.data.salesOrders.CANCELLED === 1 && r.data.recentActivity.every((x) => x.documentNo), r.body);
  r = await api('GET', `/sales-quotations/${q.quotationId}`);
  check('Quotation history has who and when', ['CREATED', 'EDITED', 'SENT', 'REVISION_CREATED', 'ACCEPTED'].every((x) => r.data.history.some((h) => h.action === x && h.performedByName && h.performedAt)), r.data.history);
  const audits = await prisma.userAudit.count({ where: { companyId: a.companyId, entityName: { in: ['customer_enquiry', 'sales_quotation', 'customer_purchase_order', 'sales_order'] } } });
  check('Audit log rows were written', audits > 20, audits);
  r = await api('GET', `/sales-documents/customer-po/${po.customerPoId}/attachments`);
  check('List attachments', r.status === 200 && Array.isArray(r.data) && r.data.length === 0, r.body);
  const form = (name) => { const f = new FormData(); f.append('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), name); return f; };
  r = await api('POST', `/sales-documents/customer-po/${po.customerPoId}/attachments`, form('virus.exe'));
  check('Disallowed file type is refused', r.status === 400 && r.code === 'SALES_FILE_INVALID', r.body);
  r = await api('POST', `/sales-documents/customer-po/${po.customerPoId}/attachments`, form('ABC-PO-105.pdf'));
  if (r.status === 503) {
    check('Upload without a storage bucket gives a clear error and saves nothing', r.code === 'SALES_STORAGE_UNAVAILABLE' && !(await prisma.fileAsset.count({ where: { organizationId: a.companyId.toString() } })), r.body);
    console.log('NOTE  GCS_BUCKET is not set here, so a successful upload was NOT tested');
  } else {
    const fileId = r.data.fileAssetId;
    check('Upload attachment', r.status === 201 && fileId, r.body);
    r = await api('DELETE', `/sales-documents/customer-po/${po.customerPoId}/attachments/${fileId}`);
    check('Delete attachment', r.status === 200, r.body);
  }

  console.log('\n--- Permissions and tenant isolation');
  for (const [path, body] of [
    ['/customer-enquiries', enquiry()],
    ['/sales-quotations', quote({ customerId: a.customer })],
    ['/customer-purchase-orders', poFrom(q)],
    ['/sales-orders', { customerPoId: po.customerPoId, orderDate: isoDay() }],
  ]) {
    r = await call(viewer.token, 'GET', `${A}${path}`);
    const post = await call(viewer.token, 'POST', `${A}${path}`, body);
    check(`Viewer can list but not create ${path}`, r.status === 200 && post.status === 403, [r.status, post.status]);
    r = await call(null, 'GET', `${A}${path}`);
    check(`No login: ${path} refused`, r.status === 401, r.status);
    r = await call(other.token, 'GET', `${A}${path}`);
    check(`Other company cannot list ${path}`, r.status === 403, r.status);
  }
  const B = `/companies/${b.companyId}`;
  for (const [name, path] of [
    ['enquiry', `/customer-enquiries/${enq.enquiryId}`],
    ['quotation', `/sales-quotations/${q.quotationId}`],
    ['customer PO', `/customer-purchase-orders/${po.customerPoId}`],
    ['sales order', `/sales-orders/${so.salesOrderId}`],
    ['attachments', `/sales-documents/sales-order/${so.salesOrderId}/attachments`],
  ]) {
    r = await call(other.token, 'GET', `${B}${path}`);
    check(`Other company gets 404 for this company's ${name}`, r.status === 404, r.status);
  }
  r = await call(other.token, 'POST', `${B}/sales-orders`, { customerPoId: po.customerPoId, orderDate: isoDay() });
  check("Other company cannot convert this company's PO", r.status === 404, r.body);
  r = await call(other.token, 'POST', `${B}/customer-enquiries`, { enquiryDate: isoDay(), source: 'PHONE', customerId: b.customer, lines: [{ itemId: b.zeta, quantity: '1' }], submit: true });
  check('Each company has its own number series', r.status === 201 && r.data.enquiryNo.endsWith('/0001'), r.body);
}

(async () => {
  const crm = await prisma.module.findUniqueOrThrow({ where: { moduleCode: 'crm' } });
  const plan = await prisma.planModule.findFirst({ where: { moduleId: crm.moduleId } });
  if (!plan) throw new Error('No subscription plan includes the crm module');
  const currency = await prisma.currency.findFirstOrThrow({ where: { isActive: true } });
  const companies = [];
  const userIds = [];
  try {
    const a = await makeCompany('A', plan.planId, crm);
    companies.push(a.companyId);
    const b = await makeCompany('B', plan.planId, crm);
    companies.push(b.companyId);
    a.userIds = userIds;
    await run(a, b, currency.currencyId.toString());
  } catch (error) {
    failures.push('script error');
    console.error(error);
  } finally {
    const leftovers = await prisma.user.findMany({ where: { username: { endsWith: `.${stamp.toLowerCase()}` } }, select: { userId: true } });
    await cleanUp(companies, leftovers.map((u) => u.userId)).then(() => console.log('\nTest companies and users deleted'), (error) => { failures.push('clean up'); console.error('CLEAN UP FAILED', companies, error); });
    await prisma.$disconnect();
  }
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log(failures.map((f) => ` - ${f}`).join('\n')); process.exitCode = 1; }
})();
