const SENSITIVE_SEED_TABLES = new Set(["learners", "marks"]);

/** @param {string} source @returns {string[]} */
function splitSqlStatements(source) {
  const statements = [];
  let start = 0;
  let state = "normal";
  let dollarTag = "";

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];

    if (state === "line-comment") {
      if (char === "\n") state = "normal";
      continue;
    }
    if (state === "block-comment") {
      if (char === "*" && next === "/") {
        state = "normal";
        index += 1;
      }
      continue;
    }
    if (state === "single-quoted") {
      if (char === "'" && next === "'") {
        index += 1;
      } else if (char === "'") {
        state = "normal";
      }
      continue;
    }
    if (state === "double-quoted") {
      if (char === '"' && next === '"') {
        index += 1;
      } else if (char === '"') {
        state = "normal";
      }
      continue;
    }
    if (state === "dollar-quoted") {
      if (source.startsWith(dollarTag, index)) {
        index += dollarTag.length - 1;
        state = "normal";
      }
      continue;
    }

    if (char === "-" && next === "-") {
      state = "line-comment";
      index += 1;
    } else if (char === "/" && next === "*") {
      state = "block-comment";
      index += 1;
    } else if (char === "'") {
      state = "single-quoted";
    } else if (char === '"') {
      state = "double-quoted";
    } else if (char === "$") {
      const match = source.slice(index).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/);
      if (match) {
        dollarTag = match[0];
        state = "dollar-quoted";
        index += dollarTag.length - 1;
      }
    } else if (char === ";") {
      statements.push(source.slice(start, index + 1));
      start = index + 1;
    }
  }

  if (start < source.length) statements.push(source.slice(start));
  return statements;
}

/** @param {string} statement @returns {boolean} */
function isExcludedDesktopDataStatement(statement) {
  const withoutComments = statement
    .replace(/--[^\r\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .trim();
  const insert = withoutComments.match(/^insert\s+into\s+(?:(?:public)\s*\.\s*)?([a-z_][a-z0-9_]*)\b/i);
  if (insert && SENSITIVE_SEED_TABLES.has(insert[1].toLowerCase())) return true;
  return /^update\s+(?:(?:public)\s*\.\s*)?learners\s+set\s+public_code\b/i.test(withoutComments);
}

/** @param {string} source @returns {string[]} */
export function findDesktopExcludedStatements(source) {
  return splitSqlStatements(source).filter(isExcludedDesktopDataStatement);
}

/**
 * Remove learner/mark seeds and hard-coded learner report access codes from
 * desktop migration copies. Website and Neon migrations remain unchanged.
 * @param {string} migrationPath
 * @param {string} source
 * @returns {string}
 */
export function stripDesktopPersonalDataSeeds(migrationPath, source) {
  const normalizedPath = migrationPath.replaceAll("\\", "/");
  if (!normalizedPath.endsWith(".sql")) return source;
  const statements = splitSqlStatements(source);
  const excluded = new Set(findDesktopExcludedStatements(source));
  return statements.filter((statement) => {
    if (!excluded.has(statement)) return true;
    const withoutComments = statement.replace(/--[^\r\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
    return !/^insert\s+into\s+(?:(?:public)\s*\.\s*)?(?:learners|marks)\b/i.test(withoutComments)
      && !/^update\s+(?:(?:public)\s*\.\s*)?learners\s+set\s+public_code\b/i.test(withoutComments);
  }).join("");
}
