/// A narrow command-line handoff for local launchers. No paths, URLs, credentials,
/// or arbitrary query parameters are accepted.
pub fn parse_startup_view(args: impl IntoIterator<Item = String>) -> Result<Option<&'static str>, ()> {
    let mut args = args.into_iter();
    match args.next().as_deref() {
        None => Ok(None),
        Some("--view") => {
            let value = args.next().ok_or(())?;
            if args.next().is_some() {
                return Err(());
            }
            match value.as_str() {
                "home" => Ok(Some("home")),
                "activity" => Ok(Some("activity")),
                "tasks" => Ok(Some("tasks")),
                "projects" => Ok(Some("projects")),
                "memory" => Ok(Some("memory")),
                "artifacts" => Ok(Some("artifacts")),
                "apps" => Ok(Some("apps")),
                "inbox" => Ok(Some("inbox")),
                "agents" => Ok(Some("agents")),
                "chat" => Ok(Some("chat")),
                "developer" => Ok(Some("developer")),
                "settings" => Ok(Some("settings")),
                _ => Err(()),
            }
        }
        _ => Err(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_a_single_known_view() {
        let parse = |args: &[&str]| parse_startup_view(args.iter().map(|s| s.to_string()));
        assert_eq!(parse(&[]), Ok(None));
        assert_eq!(parse(&["--view", "developer"]), Ok(Some("developer")));
        for args in [
            vec!["--view"],
            vec!["--view", "https://example.com"],
            vec!["--view", "tasks?token=x"],
            vec!["--view", "tasks", "--other"],
            vec!["--token", "anything"],
        ] {
            assert_eq!(parse(&args), Err(()));
        }
    }
}
