/**
 * Insert a team_table row without specifying UserId so the database
 * BEFORE INSERT trigger / team_userid_counter allocates UserId atomically.
 *
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {Record<string, unknown>} data
 * @param {Record<string, boolean>} selectFields
 * @returns {Promise<Record<string, unknown>>}
 */
export async function insertTeamRow(prisma, data, selectFields) {
  const columns = Object.keys(data).filter((key) => data[key] !== undefined);
  const colSql = columns.map((col) => `\`${col}\``).join(', ');
  const placeholders = columns.map(() => '?').join(', ');
  const values = columns.map((col) => data[col]);
  const selectSql = Object.keys(selectFields)
    .filter((col) => selectFields[col])
    .map((col) => `\`${col}\``)
    .join(', ');

  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      `INSERT INTO \`team_table\` (${colSql}) VALUES (${placeholders})`,
      ...values,
    );
    const rows = await tx.$queryRawUnsafe(
      `SELECT ${selectSql} FROM \`team_table\` WHERE \`id\` = LAST_INSERT_ID()`,
    );
    return rows[0];
  });
}
