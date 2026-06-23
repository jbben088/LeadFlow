const XLSX = require('xlsx');
const path = require('path');

const FILE = 'C:\\Users\\BlairBass\\OneDrive - Redhawk Digital Solutions LLC\\Lead Generation\\LinkedIn Connections.xlsx';
const wb = XLSX.readFile(FILE);
console.log('Sheets:', wb.SheetNames);
const ws = wb.Sheets[wb.SheetNames[0]];
const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
console.log('Row count:', rows.length);
console.log('Columns:', Object.keys(rows[0] || {}));
console.log('Sample row 0:', JSON.stringify(rows[0]));
console.log('Sample row 1:', JSON.stringify(rows[1]));
