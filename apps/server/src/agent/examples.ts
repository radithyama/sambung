/**
 * Labelled messages for measuring task suggestions. All of them are invented,
 * sent by Budi on Monday 4 January 2027. These examples also guided the rules,
 * so the score shows regressions, not how well unseen messages would do.
 */
export interface Example {
  text: string;
  /** Null when the message is not a task. */
  expected: { assignee: 'sari' | 'budi' | 'maya' | null; dueDate: string | null } | null;
}

const task = (
  text: string,
  assignee: 'sari' | 'budi' | 'maya' | null,
  dueDate: string | null = null,
): Example => ({ text, expected: { assignee, dueDate } });
const chat = (text: string): Example => ({ text, expected: null });

export const EXAMPLES: Example[] = [
  task("I'll send the report by Friday", 'budi', '2027-01-08'),
  task('I will update the pricing page tomorrow', 'budi', '2027-01-05'),
  task('Let me check the server logs today.', 'budi', '2027-01-04'),
  task('Sari, can you review the contract before Wednesday?', 'sari', '2027-01-06'),
  task('Maya please design the new banner', 'maya'),
  task('Could you book a meeting room for Thursday, Maya?', 'maya', '2027-01-07'),
  task('Please upload the photos tonight', null, '2027-01-04'),
  task('I can call the supplier in 3 days', 'budi', '2027-01-07'),
  task("Good idea! I'll draft the announcement next week.", 'budi', '2027-01-11'),
  task('Sari could you please share the slides', 'sari'),
  task('I will finish the migration by 2027-01-20', 'budi', '2027-01-20'),
  task("I'm going to test the installer this afternoon", 'budi'),
  task('Saya akan kirim laporan hari Jumat', 'budi', '2027-01-08'),
  task('Sari, tolong cek invoice ini besok ya', 'sari', '2027-01-05'),
  task('Maya bisa buatkan desain poster sebelum Kamis?', 'maya', '2027-01-07'),
  task('Biar saya hubungi pelanggan itu hari ini', 'budi', '2027-01-04'),
  task('Aku bakal selesaikan presentasi lusa', 'budi', '2027-01-06'),
  task('Tolong jadwalkan rapat minggu depan', null, '2027-01-11'),
  task('Mohon konfirmasi alamat pengiriman dalam 2 hari', null, '2027-01-06'),
  task('Gue perbaiki bug login besok pagi', 'budi', '2027-01-05'),
  task('The old logo has to go from the footer, Maya, by Tuesday', 'maya', '2027-01-05'),
  task('Action item for Sari: the budget spreadsheet', 'sari'),
  task('Laporan bulanan jadi tanggung jawab saya, selesai Jumat', 'budi', '2027-01-08'),
  chat('Good morning everyone!'),
  chat('I already sent the report yesterday'),
  chat('Did you send the invoice?'),
  chat('The report looks great'),
  chat("I'll be late today"),
  chat("I won't finish this by Friday"),
  chat("Please don't deploy on Friday"),
  chat('Lunch at 12 on Friday?'),
  chat('Who reviewed the contract?'),
  chat('The meeting was moved to Thursday'),
  chat('I can see the problem now'),
  chat('Thanks for the quick update'),
  chat('If I send it tomorrow, will that be too late?'),
  chat('Load test finished with no errors'),
  chat('That was a good call'),
  chat('I will never understand this printer'),
  chat('Happy birthday Maya!'),
  chat('Can you hear me?'),
  chat('Sudah saya kirim kemarin'),
  chat('Laporannya bagus sekali'),
  chat('Jangan hapus file itu'),
  chat('Rapatnya pindah ke hari Kamis'),
  chat('Saya tidak bisa kirim hari ini'),
  chat('Terima kasih banyak semuanya'),
  chat('Makan siang bareng besok?'),
  chat('Siapa yang pesan kopi?'),
  chat('I can fix dinner tonight if you are hungry, haha'),
];
