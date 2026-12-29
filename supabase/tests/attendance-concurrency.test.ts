// Local-only integration test. No connection strings or existing clusters.
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { once } from "node:events";
import { test } from "vitest";
import { strict as assert } from "node:assert";
import process from "node:process";

const owner = randomUUID(),
  semester = randomUUID(),
  subject = randomUUID();
const section = randomUUID(),
  version = randomUUID(),
  entry = randomUUID();
const day = "((statement_timestamp() at time zone 'Asia/Kolkata')::date - 7)";
const setup = `
create schema auth;
create table auth.users(id uuid primary key);
create role anon;
create role authenticated;
create role service_role bypassrls;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
$$;
grant usage on schema auth to authenticated,service_role;
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text);
`;
const seed = `
insert into auth.users values('${owner}');
insert into semesters(id,user_id,number) values('${semester}','${owner}',1);
insert into subjects(id,user_id,semester_id,code,name,credits) values('${subject}','${owner}','${semester}','TEST','Synthetic',1);
insert into academic_sections(id,user_id,semester_id,label) values('${section}','${owner}','${semester}','Test');
insert into timetable_versions(id,user_id,semester_id,section_id,label,timezone,starts_on,ends_on_exclusive,status)
values('${version}','${owner}','${semester}','${section}','Test','Asia/Kolkata',${day}-30,${day}+30,'active');
insert into timetable_entries(id,user_id,semester_id,section_id,version_id,subject_id,subject_code,subject_label,weekday,starts_at,ends_at,attendance_units)
values('${entry}','${owner}','${semester}','${section}','${version}','${subject}','TEST','Test',extract(isodow from ${day}),'10:00','11:00',1);
`;
const save = (date: string) => `
set local role authenticated;
set local request.jwt.claim.sub = '${owner}';
select m4c_save_attendance('${entry}',${date},'present',1,1,0);
reset role;`;

// Real D3 acceptance through D4's public review entry point.
function closure(date: string) {
  const source = randomUUID(),
    run = randomUUID(),
    candidate = randomUUID();
  return {
    prepare: `
    insert into academic_sources(id,user_id,semester_id,source_kind,object_key,original_filename,mime_type,size_bytes,sha256,status)
    values('${source}','${owner}','${semester}','document','${owner}/${source}/original.pdf','test.pdf','application/pdf',10,repeat('a',64),'ready');
    insert into extraction_runs(id,user_id,semester_id,source_id,source_revision,status,provider_id,provider_version,deadline_at)
    values('${run}','${owner}','${semester}','${source}',1,'completed','test','1',now());
    insert into event_candidates(id,user_id,semester_id,source_id,run_id,page_number,line_number,evidence_quote,method,proposed,draft)
    select '${candidate}','${owner}','${semester}','${source}','${run}',1,1,'Test','pdf_text',d,d from
      (select jsonb_build_object('title','${candidate}','category','closure','description','',
      'starts_on',${date},'ends_on_exclusive',${date}+1,'start_time',null,'end_time',null,
      'venue',null,'subject_label',null,'exam_type',null) d) fixture;`,
    approve: `
    set local role service_role;
    select m4b_review_candidates('${owner}','${run}',1,gen_random_uuid(),
      jsonb_build_array(jsonb_build_object('candidate_id',id,'expected_revision',1,'action','accept',
      'draft',draft,'evidence_reviewed',true))) from event_candidates where id='${candidate}';
    reset role;`,
  };
}

function serverBin() {
  const config = (key: string) =>
    execFileSync("pg_config", [key], {
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  try {
    const bin = config("--bindir");
    if (
      existsSync(join(config("--sharedir"), "postgres.bki")) &&
      ["initdb", "pg_ctl", "psql"].every((tool) =>
        existsSync(
          join(bin, tool + (process.platform === "win32" ? ".exe" : "")),
        ),
      )
    )
      return bin;
  } catch {
    // pg_config is optional on developer machines.
  }
}
const bin = serverBin();

test.skipIf(!bin)(
  "two PostgreSQL sessions serialize calendar approvals and attendance writes",
  { timeout: 60000 },
  async () => {
    const socket = createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const address = socket.address();
    assert(address && typeof address !== "string");
    const port = String(address.port);
    socket.close();
    const root = mkdtempSync(join(tmpdir(), "bunkbuddy-pg-"));
    const dir = join(root, "data");
    const bootstrap = join(root, "init");
    const secret = randomBytes(32).toString("hex");
    // Do not inherit PGHOST, PGSERVICE, connection options or user psql startup files.
    const options = {
      windowsHide: true,
      encoding: "utf8" as const,
      env: {
        PATH: bin + delimiter + process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: tmpdir(),
        TMP: tmpdir(),
        HOME: root,
      },
    };
    const args = [
      "-X",
      "-w",
      "-qAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-v",
      "VERBOSITY=verbose",
      "-h",
      "127.0.0.1",
      "-p",
      port,
      "-U",
      "fixture",
      "-d",
      "postgres",
    ];
    const client = {
      ...options,
      env: {
        ...options.env,
        PGPASSWORD: secret,
        PGCONNECT_TIMEOUT: "4",
        PGOPTIONS:
          "-c statement_timeout=12000 -c idle_in_transaction_session_timeout=15000",
      },
    };
    const query = (input: string) =>
      execFileSync("psql", args, { ...client, input, timeout: 20000 }).trim();
    let started = false;
    try {
      // initdb expects a pathname. Use only a fresh throwaway cluster secret.
      writeFileSync(bootstrap, secret + "\n", { mode: 0o600, flag: "wx" });
      execFileSync(
        "initdb",
        [
          "-D",
          dir,
          "-U",
          "fixture",
          "--no-locale",
          "-E",
          "UTF8",
          "-N",
          "-A",
          "scram-sha-256",
          "--pwfile=" + bootstrap,
        ],
        options,
      );
      rmSync(bootstrap);
      execFileSync(
        "pg_ctl",
        [
          "-D",
          dir,
          "-l",
          join(dir, "test.log"),
          "-o",
          "-h 127.0.0.1 -p " + port + " -c unix_socket_directories=''",
          "-w",
          "start",
        ],
        options,
      );
      started = true;
      const files = [
        "202612050001_initial.sql",
        "202612060001_m4b_timetable_foundation.sql",
        "202612060002_m4b_sources_csv.sql",
        "202612060003_m4b_calendar_review.sql",
        "202612070001_m4b_calendar_reimport.sql",
        "202612290001_m4c_attendance_marks.sql",
      ];
      query(
        [
          setup,
          ...files.map((file) =>
            readFileSync(
              new URL("../migrations/" + file, import.meta.url),
              "utf8",
            ),
          ),
          seed,
        ].join("\n"),
      );

      async function race(
        first: string,
        second: string,
        expectedError?: RegExp,
      ) {
        const holder = spawn("psql", args, client);
        const done = once(holder, "close");
        let errors = "";
        holder.stderr.on("data", (data) => {
          errors += data;
        });
        holder.stdin.write("begin;\n" + first + "\nselect 'locked';\n");
        try {
          let output = "";
          for await (const chunk of holder.stdout.iterator({
            destroyOnReturn: false,
          })) {
            output += chunk;
            if (output.includes("locked")) break;
          }
          assert.match(output, /locked/, errors);
          const waiter = spawn("psql", args, client);
          const finished = once(waiter, "close");
          let failure = "";
          waiter.stderr.on("data", (data) => {
            failure += data;
          });
          waiter.stdout.resume();
          waiter.stdin.end("begin;\n" + second + "\ncommit;\n");
          // Release only after PostgreSQL reports an actual lock wait by another PID.
          holder.stdin.end(`do $$ begin
          for i in 1..500 loop
            perform pg_stat_clear_snapshot();
            if exists (select 1 from pg_stat_activity where datname=current_database()
              and pid<>pg_backend_pid() and pg_backend_pid()=any(pg_blocking_pids(pid))) then return; end if;
            perform pg_sleep(0.01);
          end loop;
          raise exception 'Second session did not block';
        end $$;
        commit;\n`);
          holder.stdout.resume();
          const [[code], [other]] = await Promise.all([done, finished]);
          assert.equal(code, 0, errors);
          if (expectedError) {
            assert.notEqual(other, 0);
            assert.match(failure, expectedError);
          } else assert.equal(other, 0, failure);
        } finally {
          if (!holder.stdin.writableEnded) holder.stdin.end("rollback;\n");
          await done;
        }
      }

      const previous = day + "-7";
      const early = closure(day),
        late = closure(previous);
      query(early.prepare + late.prepare);
      // Approval first forces a fresh eligibility check.
      await race(early.approve, save(day), /22023:.*calendar/);
      assert.equal(query("select count(*) from attendance_mark_history;"), "0");
      // Competing first saves yield exactly one revision.
      await race(
        save(day + "-14"),
        save(day + "-14"),
        /40001:.*revision conflict/,
      );
      assert.equal(query("select count(*) from attendance_mark_history;"), "1");
      // Save first retains the mark but a later closure excludes it.
      await race(save(previous), late.approve);
      assert.equal(
        query(`set request.jwt.claim.sub='${owner}';
        select count(*) from attendance_marks;
        select count(*) from academic_events;
        select count(*) from m4c_countable_attendance('${semester}') where original_date=${previous};`).replaceAll(
          "\r",
          "",
        ),
        "2\n2\n0",
      );
    } finally {
      if (started)
        execFileSync(
          "pg_ctl",
          ["-D", dir, "-m", "fast", "-w", "stop"],
          options,
        );
      rmSync(root, { recursive: true, force: true, maxRetries: 4 });
    }
  },
);
