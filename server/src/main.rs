mod api;
mod cards;
mod ledger;
mod pricing;
mod upstream;

use anyhow::{Context, Result, ensure};
use clap::{Parser, Subcommand};
use std::{fs, net::SocketAddr, path::PathBuf};
use tokio::net::TcpListener;
use url::{Host, Url};

#[derive(Parser)]
#[command(version, about = "Grading Workbench site credits")]
struct Args {
    #[arg(
        long,
        global = true,
        env = "GRADING_DB",
        default_value = ".grading-data/credits.sqlite3"
    )]
    db: PathBuf,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    Serve {
        #[arg(long, env = "GRADING_LISTEN", default_value = "127.0.0.1:8787")]
        listen: SocketAddr,
        #[arg(long, env = "GRADING_ORIGIN", default_value = "http://127.0.0.1:5173")]
        origin: Url,
        /// Send requests with a dummy credential to an HTTP loopback test server.
        #[arg(long)]
        mock_upstream: Option<Url>,
    },
    Cards(cards::CardsArgs),
}

fn localhost(url: &Url) -> bool {
    match url.host() {
        Some(Host::Ipv4(address)) => address.is_loopback(),
        Some(Host::Ipv6(address)) => address.is_loopback(),
        Some(Host::Domain(host)) => host == "localhost",
        None => false,
    }
}

fn validate_origin(origin: &Url) -> Result<()> {
    ensure!(
        (origin.scheme() == "https" || origin.scheme() == "http" && localhost(origin))
            && origin.host().is_some()
            && origin.path() == "/"
            && origin.username().is_empty()
            && origin.password().is_none()
            && origin.query().is_none()
            && origin.fragment().is_none(),
        "use an HTTPS origin or an HTTP loopback origin for local development"
    );
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    let Args { db, command } = Args::parse();
    if let Some(directory) = db.parent().filter(|path| !path.as_os_str().is_empty()) {
        fs::create_dir_all(directory).context("create database directory")?;
    }
    match command {
        Command::Cards(args) => cards::run(&ledger::Db::open(db)?, args),
        Command::Serve {
            listen,
            origin,
            mock_upstream,
        } => {
            ensure!(
                listen.ip().is_loopback(),
                "the API must listen on a loopback address"
            );
            validate_origin(&origin)?;
            let upstream = match mock_upstream {
                Some(url) => {
                    ensure!(
                        localhost(&origin),
                        "mock upstream is restricted to local development"
                    );
                    upstream::Upstream::mock(url)?
                }
                None => {
                    let key = std::env::var("OPENAI_API_KEY")
                        .context("OPENAI_API_KEY is required for the live upstream")?;
                    upstream::Upstream::openai(&key)?
                }
            };
            let listener = TcpListener::bind(listen)
                .await
                .context("bind API listener")?;
            // Only the service owns the recovery lock. Card commands use SQLite transactions.
            let database = ledger::Db::open(&db)?;
            let mut lock_path = fs::canonicalize(&db)?.into_os_string();
            lock_path.push(".serve.lock");
            let lock = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(lock_path)
                .context("open database service lock")?;
            lock.try_lock()
                .context("another service already owns this database")?;
            database.recover()?;
            let (app, drain) = api::router(database, upstream, origin)?;
            println!("Listening on {}", listener.local_addr()?);
            let server = axum::serve(listener, app)
                .with_graceful_shutdown(shutdown())
                .await;
            drain.wait().await;
            drop(lock);
            server?;
            Ok(())
        }
    }
}

async fn shutdown() {
    #[cfg(unix)]
    if let Ok(mut terminate) =
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
    {
        tokio::select! {
            _ = terminate.recv() => {},
            _ = tokio::signal::ctrl_c() => {},
        }
        return;
    }
    let _ = tokio::signal::ctrl_c().await;
}
