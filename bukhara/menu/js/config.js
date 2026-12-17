// Public settings for the Bukhara QR menu.
// Safe to publish: the anon key can only do what the database rules (RLS in supabase/schema.sql) allow.
// NEVER put the service_role key here.
window.BUKHARA = {
  SUPABASE_URL: 'https://jsukdcvnsqsqcvulmupm.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpzdWtkY3Zuc3FzcWN2dWxtdXBtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc1MzgzNzUsImV4cCI6MjExMzExNDM3NX0.T3nlWo3KWhEwwIdwBCRmHT3LFb33_dEDveRFLvAoqqU',

  // WhatsApp fallback numbers, international format, digits only (1 868 + local number).
  // TODO-CONFIRM-WITH-OWNER: confirm each of these numbers has WhatsApp.
  WHATSAPP: {
    'san-juan': '18687874992',
    'curepe': '18684743430',
    'arima': '18687774992',
    'broadway-arima': '18684774992'
  },

  // Backup refresh (ms) for order status and the owner's board, in case live updates drop.
  POLL_MS: 15000
};
