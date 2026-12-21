#![deny(unsafe_op_in_unsafe_fn)]

#[cfg(not(windows))]
compile_error!("echa-workspace-fs requires Windows NT handle-relative filesystem APIs");

mod windows_fs;

#[cfg(test)]
mod tests;

use std::sync::Arc;

use napi::{
    Env, Error, Result, Status,
    bindgen_prelude::{AsyncTask, Buffer, Task},
};
use napi_derive::napi;

use windows_fs::{
    Cancellation, DirectoryEntry, DirectoryPage, FsError, ReplaceOutcome, SearchMatch, SearchPage,
    WorkspaceCapability,
};

#[napi]
pub struct CancellationToken {
    inner: Cancellation,
}

#[napi]
impl CancellationToken {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self {
            inner: Cancellation::new(),
        }
    }

    #[napi]
    pub fn cancel(&self) {
        self.inner.cancel();
    }
}

impl Default for CancellationToken {
    fn default() -> Self {
        Self::new()
    }
}

#[napi]
pub struct WorkspaceRoot {
    capability: Option<Arc<WorkspaceCapability>>,
}

#[napi]
impl WorkspaceRoot {
    #[napi]
    pub fn read_file(
        &self,
        relative_path: String,
        max_bytes: Option<u32>,
        cancellation: Option<&CancellationToken>,
    ) -> Result<AsyncTask<ReadFileTask>> {
        let capability = self.capability()?;
        let max_bytes = max_bytes.unwrap_or(windows_fs::MAX_READ_BYTES as u32) as usize;
        Ok(AsyncTask::new(ReadFileTask {
            capability,
            relative_path,
            max_bytes,
            cancellation: cancellation
                .map(|value| value.inner.clone())
                .unwrap_or_else(Cancellation::new),
        }))
    }

    #[napi]
    pub fn list_directory(
        &self,
        relative_path: Option<String>,
        max_entries: Option<u32>,
        cancellation: Option<&CancellationToken>,
    ) -> Result<AsyncTask<ListDirectoryTask>> {
        let capability = self.capability()?;
        let max_entries = max_entries.unwrap_or(200) as usize;
        Ok(AsyncTask::new(ListDirectoryTask {
            capability,
            relative_path: relative_path.unwrap_or_default(),
            max_entries,
            cancellation: cancellation
                .map(|value| value.inner.clone())
                .unwrap_or_else(Cancellation::new),
        }))
    }

    #[napi]
    pub fn search_text(
        &self,
        query: String,
        max_files: Option<u32>,
        max_bytes: Option<u32>,
        max_matches: Option<u32>,
        cancellation: Option<&CancellationToken>,
    ) -> Result<AsyncTask<SearchTextTask>> {
        let capability = self.capability()?;
        Ok(AsyncTask::new(SearchTextTask {
            capability,
            query,
            max_files: max_files.unwrap_or(windows_fs::MAX_SEARCH_FILES as u32) as usize,
            max_bytes: max_bytes.unwrap_or(windows_fs::MAX_SEARCH_BYTES as u32) as usize,
            max_matches: max_matches.unwrap_or(windows_fs::MAX_SEARCH_MATCHES as u32) as usize,
            cancellation: cancellation
                .map(|value| value.inner.clone())
                .unwrap_or_else(Cancellation::new),
        }))
    }

    #[napi]
    pub fn replace_file(
        &self,
        relative_path: String,
        expected_sha256: String,
        replacement: Buffer,
        cancellation: Option<&CancellationToken>,
    ) -> Result<AsyncTask<ReplaceFileTask>> {
        let capability = self.capability()?;
        Ok(AsyncTask::new(ReplaceFileTask {
            capability,
            relative_path,
            expected_sha256,
            replacement: replacement.to_vec(),
            cancellation: cancellation
                .map(|value| value.inner.clone())
                .unwrap_or_else(Cancellation::new),
        }))
    }

    #[napi]
    pub fn create_file(&self, relative_path: String, content: Buffer, cancellation: Option<&CancellationToken>) -> Result<AsyncTask<CreateFileTask>> {
        if content.len() > windows_fs::MAX_MUTATION_BYTES { return Err(to_napi_error(FsError::LimitExceeded)); }
        Ok(AsyncTask::new(CreateFileTask { capability: self.capability()?, relative_path, content: content.to_vec(),
            cancellation: cancellation.map(|value| value.inner.clone()).unwrap_or_else(Cancellation::new) }))
    }

    #[napi]
    pub fn remove_created_file(&self, relative_path: String, expected_sha256: String, expected_identity: String, cancellation: Option<&CancellationToken>) -> Result<AsyncTask<RemoveCreatedFileTask>> {
        Ok(AsyncTask::new(RemoveCreatedFileTask { capability: self.capability()?, relative_path, expected_sha256, expected_identity,
            cancellation: cancellation.map(|value| value.inner.clone()).unwrap_or_else(Cancellation::new) }))
    }

    #[napi]
    pub fn create_skill_file(
        &self,
        name: String,
        content: Buffer,
        cancellation: Option<&CancellationToken>,
    ) -> Result<AsyncTask<CreateSkillFileTask>> {
        if content.len() > windows_fs::MAX_MUTATION_BYTES {
            return Err(to_napi_error(FsError::LimitExceeded));
        }
        let capability = self.capability()?;
        Ok(AsyncTask::new(CreateSkillFileTask {
            capability,
            name,
            content: content.to_vec(),
            cancellation: cancellation
                .map(|value| value.inner.clone())
                .unwrap_or_else(Cancellation::new),
        }))
    }

    #[napi]
    pub fn rollback_file(
        &self,
        rollback_id: String,
        expected_current_sha256: String,
        cancellation: Option<&CancellationToken>,
    ) -> Result<AsyncTask<RollbackFileTask>> {
        let capability = self.capability()?;
        Ok(AsyncTask::new(RollbackFileTask {
            capability,
            rollback_id,
            expected_current_sha256,
            cancellation: cancellation
                .map(|value| value.inner.clone())
                .unwrap_or_else(Cancellation::new),
        }))
    }

    /// Releases the root capability after any in-flight operation has completed.
    #[napi]
    pub fn close(&mut self) {
        self.capability.take();
    }
}

impl WorkspaceRoot {
    fn capability(&self) -> Result<Arc<WorkspaceCapability>> {
        self.capability
            .as_ref()
            .cloned()
            .ok_or_else(|| Error::new(Status::GenericFailure, "WORKSPACE_CAPABILITY_CLOSED"))
    }
}

#[napi]
pub fn open_workspace_root(
    absolute_root: String,
    expected_device: String,
    expected_inode: String,
) -> Result<WorkspaceRoot> {
    let capability = WorkspaceCapability::open(&absolute_root, &expected_device, &expected_inode)
        .map_err(to_napi_error)?;
    Ok(WorkspaceRoot {
        capability: Some(Arc::new(capability)),
    })
}

#[napi(object)]
pub struct NativeDirectoryEntry {
    pub name: String,
    pub kind: String,
    pub size: f64,
}

#[napi(object)]
pub struct NativeDirectoryPage {
    pub entries: Vec<NativeDirectoryEntry>,
    pub truncated: bool,
}

#[napi(object)]
pub struct NativeSearchMatch {
    pub path: String,
    pub line: u32,
    pub excerpt: String,
}

#[napi(object)]
pub struct NativeSearchPage {
    pub matches: Vec<NativeSearchMatch>,
    pub files_scanned: u32,
    pub bytes_scanned: f64,
    pub truncated: bool,
}

#[napi(object)]
pub struct NativeReplaceResult {
    pub original_sha256: String,
    pub updated_sha256: String,
    pub rollback_id: Option<String>,
}

pub struct ReadFileTask {
    capability: Arc<WorkspaceCapability>,
    relative_path: String,
    max_bytes: usize,
    cancellation: Cancellation,
}

impl Task for ReadFileTask {
    type Output = Vec<u8>;
    type JsValue = Buffer;

    fn compute(&mut self) -> Result<Self::Output> {
        self.capability
            .read_file(&self.relative_path, self.max_bytes, &self.cancellation)
            .map_err(to_napi_error)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output.into())
    }
}

pub struct ListDirectoryTask {
    capability: Arc<WorkspaceCapability>,
    relative_path: String,
    max_entries: usize,
    cancellation: Cancellation,
}

impl Task for ListDirectoryTask {
    type Output = DirectoryPage;
    type JsValue = NativeDirectoryPage;

    fn compute(&mut self) -> Result<Self::Output> {
        self.capability
            .list_directory(&self.relative_path, self.max_entries, &self.cancellation)
            .map_err(to_napi_error)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(directory_page(output))
    }
}

pub struct SearchTextTask {
    capability: Arc<WorkspaceCapability>,
    query: String,
    max_files: usize,
    max_bytes: usize,
    max_matches: usize,
    cancellation: Cancellation,
}

pub struct ReplaceFileTask {
    capability: Arc<WorkspaceCapability>,
    relative_path: String,
    expected_sha256: String,
    replacement: Vec<u8>,
    cancellation: Cancellation,
}

pub struct CreateFileTask { capability: Arc<WorkspaceCapability>, relative_path: String, content: Vec<u8>, cancellation: Cancellation }
#[napi(object)]
pub struct NativeCreatedFile { pub sha256: String, pub identity: String }
impl Task for CreateFileTask {
    type Output = (String, String);
    type JsValue = NativeCreatedFile;
    fn compute(&mut self) -> Result<Self::Output> {
        self.capability.create_file(&self.relative_path, &self.content, &self.cancellation).map_err(to_napi_error)
    }
    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> { Ok(NativeCreatedFile { sha256: output.0, identity: output.1 }) }
}

pub struct RemoveCreatedFileTask { capability: Arc<WorkspaceCapability>, relative_path: String, expected_sha256: String, expected_identity: String, cancellation: Cancellation }
impl Task for RemoveCreatedFileTask {
    type Output = ();
    type JsValue = ();
    fn compute(&mut self) -> Result<()> {
        self.capability.remove_created_file(&self.relative_path, &self.expected_sha256, &self.expected_identity, &self.cancellation).map_err(to_napi_error)
    }
    fn resolve(&mut self, _env: Env, _output: ()) -> Result<()> { Ok(()) }
}

pub struct CreateSkillFileTask {
    capability: Arc<WorkspaceCapability>,
    name: String,
    content: Vec<u8>,
    cancellation: Cancellation,
}

impl Task for CreateSkillFileTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> Result<Self::Output> {
        self.capability
            .create_skill_file(&self.name, &self.content, &self.cancellation)
            .map_err(to_napi_error)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

pub struct RollbackFileTask {
    capability: Arc<WorkspaceCapability>,
    rollback_id: String,
    expected_current_sha256: String,
    cancellation: Cancellation,
}

impl Task for SearchTextTask {
    type Output = SearchPage;
    type JsValue = NativeSearchPage;

    fn compute(&mut self) -> Result<Self::Output> {
        self.capability
            .search_text(
                &self.query,
                self.max_files,
                self.max_bytes,
                self.max_matches,
                &self.cancellation,
            )
            .map_err(to_napi_error)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(search_page(output))
    }
}

impl Task for ReplaceFileTask {
    type Output = ReplaceOutcome;
    type JsValue = NativeReplaceResult;

    fn compute(&mut self) -> Result<Self::Output> {
        self.capability
            .replace_file(
                &self.relative_path,
                &self.expected_sha256,
                &self.replacement,
                &self.cancellation,
            )
            .map_err(to_napi_error)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(replace_result(output))
    }
}

impl Task for RollbackFileTask {
    type Output = ReplaceOutcome;
    type JsValue = NativeReplaceResult;

    fn compute(&mut self) -> Result<Self::Output> {
        self.capability
            .rollback_file(
                &self.rollback_id,
                &self.expected_current_sha256,
                &self.cancellation,
            )
            .map_err(to_napi_error)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(replace_result(output))
    }
}

fn directory_page(page: DirectoryPage) -> NativeDirectoryPage {
    NativeDirectoryPage {
        entries: page.entries.into_iter().map(directory_entry).collect(),
        truncated: page.truncated,
    }
}

fn directory_entry(entry: DirectoryEntry) -> NativeDirectoryEntry {
    NativeDirectoryEntry {
        name: entry.name,
        kind: entry.kind.to_owned(),
        size: entry.size as f64,
    }
}

fn search_page(page: SearchPage) -> NativeSearchPage {
    NativeSearchPage {
        matches: page.matches.into_iter().map(search_match).collect(),
        files_scanned: page.files_scanned,
        bytes_scanned: page.bytes_scanned as f64,
        truncated: page.truncated,
    }
}

fn search_match(value: SearchMatch) -> NativeSearchMatch {
    NativeSearchMatch {
        path: value.path,
        line: value.line,
        excerpt: value.excerpt,
    }
}

fn replace_result(value: ReplaceOutcome) -> NativeReplaceResult {
    NativeReplaceResult {
        original_sha256: value.original_sha256,
        updated_sha256: value.updated_sha256,
        rollback_id: value.rollback_id,
    }
}

fn to_napi_error(error: FsError) -> Error {
    let status = match error {
        FsError::InvalidPath | FsError::UnsupportedRoot => Status::InvalidArg,
        FsError::Cancelled => Status::Cancelled,
        _ => Status::GenericFailure,
    };
    Error::new(status, error.code())
}
