use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

// A deleted definition retains only its ID. Null wins over edits and archival.
pub(crate) type Statuses = BTreeMap<String, Option<CustomStatus>>;
const INVALID: &str = "自定义状态格式无效";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct CustomStatus {
    title: String,
    kind: String,
    options: Vec<StatusOption>,
    archived: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    revision: String,
    #[serde(
        default,
        rename = "archiveRevision",
        skip_serializing_if = "String::is_empty"
    )]
    archive_revision: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct StatusOption {
    id: String,
    label: String,
    color: u8,
}

pub(crate) fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

impl CustomStatus {
    fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        let mut labels = HashSet::new();
        !self.title.trim().is_empty()
            && (self.revision.is_empty() || valid_id(&self.revision))
            && (self.archive_revision.is_empty() || valid_id(&self.archive_revision))
            && match self.kind.as_str() {
                "binary" => self.options.len() == 2,
                "ordinal" | "category" => (2..=5).contains(&self.options.len()),
                _ => false,
            }
            && self.options.iter().all(|o| {
                valid_id(&o.id)
                    && ids.insert(&o.id)
                    && !o.label.trim().is_empty()
                    && labels.insert(&o.label)
                    && o.color < 10
            })
    }
}

fn validate_statuses(statuses: &Statuses) -> Result<(), String> {
    if statuses
        .iter()
        .all(|(id, s)| valid_id(id) && s.as_ref().is_none_or(CustomStatus::valid))
    {
        Ok(())
    } else {
        Err(INVALID.into())
    }
}

pub(crate) fn read_statuses(value: Option<&Value>) -> Result<Statuses, String> {
    let Some(value) = value else {
        return Ok(Statuses::new());
    };
    let statuses = Statuses::deserialize(value).map_err(|_| INVALID)?;
    validate_statuses(&statuses)?;
    Ok(statuses)
}

pub(crate) fn merge_statuses(local: &mut Statuses, incoming: &Statuses) -> Result<bool, String> {
    validate_statuses(incoming)?;
    let mut changed = false;
    for (id, status) in incoming {
        let Some(slot) = local.get_mut(id) else {
            local.insert(id.clone(), status.clone());
            changed = true;
            continue;
        };
        let Some(old) = slot else { continue };
        let Some(status) = status else {
            *slot = None;
            changed = true;
            continue;
        };
        if old.kind != status.kind
            || !old
                .options
                .iter()
                .map(|o| &o.id)
                .eq(status.options.iter().map(|o| &o.id))
            || (old.revision == status.revision
                && (old.title != status.title || old.options != status.options))
        {
            return Err("自定义状态编号冲突".into());
        }
        if status.revision > old.revision {
            old.title.clone_from(&status.title);
            old.options.clone_from(&status.options);
            old.revision.clone_from(&status.revision);
            changed = true;
        }
        // Unversioned archives retain the v5 rule. A later explicit restore takes precedence.
        if status.archive_revision > old.archive_revision
            || (status.archive_revision == old.archive_revision && status.archived && !old.archived)
        {
            old.archived = status.archived;
            old.archive_revision.clone_from(&status.archive_revision);
            changed = true;
        }
    }
    Ok(changed)
}

pub(crate) fn validate_answers(row: &Value, statuses: &Statuses) -> Result<(), String> {
    let Some(answers) = row.get("customAnswers") else {
        return Ok(());
    };
    let valid = answers.as_object().is_some_and(|answers| {
        answers.iter().all(|(id, answer)| {
            let Some(answer) = answer.as_str().filter(|id| valid_id(id)) else {
                return false;
            };
            statuses.get(id).is_some_and(|s| {
                s.as_ref()
                    .is_none_or(|s| s.options.iter().any(|o| o.id == answer))
            })
        })
    });
    if valid {
        Ok(())
    } else {
        Err("自定义状态答案无效".into())
    }
}

pub(crate) fn purge_deleted_answers(row: &mut Value, statuses: &Statuses) {
    let Some(answers) = row.get_mut("customAnswers").and_then(Value::as_object_mut) else {
        return;
    };
    let before = answers.len();
    answers.retain(|id, _| !matches!(statuses.get(id), Some(None)));
    if before > 0 && answers.is_empty() {
        row.as_object_mut().unwrap().remove("customAnswers");
    }
}
