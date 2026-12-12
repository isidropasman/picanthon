const formatter = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'medium',
  timeZone: 'America/Argentina/Buenos_Aires',
});

export function formatReviewDate(date: Date): string {
  return formatter.format(date);
}
